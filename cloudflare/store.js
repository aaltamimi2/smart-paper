// Cloudflare D1 + Workers KV storage adapter for Smart Paper.
// Keeps lightweight structured metadata in D1 and binary images/audio + large paper bodies in KV.

import { sourceRefOf } from '../src/lib/paperName.ts';
import { readPosition } from '../src/lib/position.ts';
import { READER_LIMITS } from '../src/lib/readers/roster.ts';
import { mover, through } from '../src/lib/again/moves.ts';
import { movedCall, movedFilm, movedPlace, movedSources, movedText, picturesOfFilm } from './again.js';

const D1_BODY_THRESHOLD_BYTES = 450_000;
const MAX_PAPER_BODY_BYTES = 20 * 1024 * 1024;
const MAX_ASSET_BYTES = 20 * 1024 * 1024;
// A value in KV can have 25 MiB
const MAX_ORIGINAL_BYTES = 24 * 1024 * 1024;
const MAX_AUDIO_BASE64_CHARS = 16 * 1024 * 1024;
const MAX_PAPERS_PER_REQUEST = 20;
/** Journals that a reader follows, and authors, each with the names of some co-authors */
const MOST_FOLLOWED = 40;
const MOST_FOLLOWED_BYTES = 80_000;
const MAX_PROJECT_NAME = 80;
const MAX_PROJECT_PAPERS = 200;
const MAX_QUOTE = 4000;
const MAX_NOTE = 10_000;
const MAX_NOTE_SOURCES = 30;
const MAX_NOTE_ORIGIN = 60_000;
const MAX_CALL_BYTES = 1_500_000;
/** A value in D1 can have 2 MB. A film has about 50 KB. */
const MAX_FILM_BYTES = 1_500_000;
/** Searches in the list */
const MOST_RESEARCH = 100;
const MOST_ROADMAPS = 50;
const MAX_ROADMAP_NAME = 160;
const MAX_MOVES_BYTES = 5 * 1024 * 1024;
/** A spot saved at the same moment makes a new text start over with it */
const MOST_ATTEMPTS = 5;

/** What goes with a paper besides its pictures and recordings, which also have files */
const OF_A_PAPER = ['preview_tokens', 'project_papers', 'paper_notes', 'paper_labs', 'paper_films', 'exchanges', 'calls', 'paper_files', 'paper_references', 'reference_maps', 'reference_picks'];

const VALID_SHELVES = new Set(['want', 'reading', 'read', 'dropped']);
const VALID_RATINGS = new Set([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]);
const VALID_SOURCE_TYPES = new Set(['pdf', 'arxiv']);
const VALID_ASSET_KINDS = new Set(['page', 'figure', 'table']);
const VALID_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const VALID_AUDIO_MIMES = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/ogg']);
const DAY_MS = 86_400_000;
const DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
/** As exact as it is known. Empty when it was looked for and not found */
const PUBLISHED_RE = /^(?:[0-9]{4}(?:-[0-9]{2}){0,2})?$/;
const SAFE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

export class StoreError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** Every reading of a paper has a key of its own, since KV can answer with what a key had before for a minute. */
function paperBodyKvKey(ownerId, paperId, edition = 1) {
  return `paper_body:${ownerId}:${paperId}${edition > 1 ? `:${edition}` : ''}`;
}

/** Where the words of one edition of a paper went in the next */
function movesKvKey(ownerId, paperId, from) {
  return `paper_moves:${ownerId}:${paperId}:${from}`;
}

function assetKvKey(ownerId, paperId, assetKey) {
  return `asset:${ownerId}:${paperId}:${assetKey}`;
}

function originalKvKey(ownerId, paperId) {
  return `original:${ownerId}:${paperId}`;
}

function audioKvKey(ownerId, audioId) {
  return `audio:${ownerId}:${audioId}`;
}

/**
 * The paragraphs of an open paper from arXiv or PubMed Central, for every reader. The number goes up when
 * `paragraphsOf` changes. The preview has the same KV, so one key never holds what two versions of it made.
 */
function foundTextKvKey(ref) {
  return `found-text/v1/${ref}`;
}
const KEEP_FOUND_SECONDS = 7 * 86_400;

/** Phones and computers set their clocks themselves, so honest ones are this close */
const CLOCK_DRIFT_MS = 60_000;

const isLaterEdition = (n) => Number.isInteger(n) && n > 1;
/** The edition of the text that a device measured a place in. Those opened before there were editions send none. */
const editionOf = (input) => (isLaterEdition(input?.edition) ? input.edition : 1);

/** The reader's place as sent by the app, or null when there is none. */
function cleanPosition(input) {
  const position = readPosition(input);
  if (!position) return null;
  const { page, leftAt, ...rest } = position;
  const capped = ({ segmentIndex, word }) => ({ segmentIndex: Math.min(10_000, segmentIndex), word: Math.min(100_000, word) });
  return {
    ...rest,
    ...capped(rest),
    // A device whose clock is ahead must not block the places that come after
    at: Math.min(rest.at, Date.now() + CLOCK_DRIFT_MS),
    ...(page?.block.length <= 128 ? { page } : {}),
    ...(leftAt ? { leftAt: { ...leftAt, ...capped(leftAt) } } : {}),
  };
}

/** Columns of `papers` that older databases lack */
const NEW_COLUMNS = { position_json: 'TEXT', opened_at: 'INTEGER', published_on: 'TEXT' };

/** Runs a query that uses one of those columns, adding what the database lacks first. */
export async function withNewColumns(db, query) {
  for (let missing = Object.keys(NEW_COLUMNS).length; ; missing--) {
    try {
      return await query();
    } catch (err) {
      const [, name] = /(?:no such column: *(?:papers\.)?|has no column named )(\w+)/i.exec(String(err?.message)) ?? [];
      if (!missing || !Object.hasOwn(NEW_COLUMNS, name)) throw err;
      await db
        .prepare(`ALTER TABLE papers ADD COLUMN ${name} ${NEW_COLUMNS[name]}`)
        .run()
        .catch((failure) => {
          // Another request may have added it in the meantime
          if (!/duplicate column/i.test(String(failure?.message))) throw failure;
        });
    }
  }
}

function sanitizeId(value, label) {
  const s = String(value || '').trim();
  if (!SAFE_ID_RE.test(s)) {
    throw new StoreError(400, `Invalid ${label}.`);
  }
  return s;
}

const isIndex = (n, most) => Number.isInteger(n) && n >= 0 && n <= most;
const isSpot = (spot) => Array.isArray(spot) && spot.length === 2 && isIndex(spot[0], 10_000) && isIndex(spot[1], 100_000);

/** Where a note belongs in its paper, or null when it is about no part of it. */
function cleanNotePlace(input) {
  if (isSpot(input?.from) && isSpot(input?.to)) return { from: input.from, to: input.to };
  if (typeof input?.block === 'string' && input.block.length <= 128) return { block: input.block };
  return null;
}

function cleanProjectName(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new StoreError(400, 'Give the project a name.');
  if (name.length > MAX_PROJECT_NAME) {
    throw new StoreError(400, `A project name can have up to ${MAX_PROJECT_NAME} characters.`);
  }
  return name;
}

/** How a note came to be, for one that wasn't typed. Null for one that was. */
function cleanNoteOrigin(input) {
  const { via, by, lab, labName, replyTo, said, callId, sources, forAgents, exchangeId, projectId } = input ?? {};
  const isId = (id) => typeof id === 'string' && SAFE_ID_RE.test(id);
  const origin = {
    ...(via === 'voice' || via === 'call' ? { via } : {}),
    ...(by === 'ai' ? { by } : {}),
    ...(by === 'ai' && isId(lab) ? { lab, ...(typeof labName === 'string' && labName ? { labName: labName.slice(0, READER_LIMITS.name) } : {}) } : {}),
    ...(isId(replyTo) ? { replyTo } : {}),
    ...(typeof said === 'string' && said.trim() ? { said: said.trim().slice(0, MAX_NOTE) } : {}),
    ...(isId(callId) ? { callId } : {}),
    ...(forAgents === true ? { forAgents } : {}),
    ...(isId(exchangeId) ? { exchangeId } : {}),
    ...(isId(projectId) ? { projectId } : {}),
    ...(Array.isArray(sources) && sources.length ? { sources: sources.slice(0, MAX_NOTE_SOURCES) } : {}),
  };
  const json = JSON.stringify(origin);
  if (json.length > MAX_NOTE_ORIGIN) throw new StoreError(400, 'This note has too many sources to save.');
  return json === '{}' ? null : json;
}

function cleanRoadmapName(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new StoreError(400, 'Give the roadmap a name.');
  if (name.length > MAX_ROADMAP_NAME) throw new StoreError(400, `A roadmap’s name can have up to ${MAX_ROADMAP_NAME} characters.`);
  return name;
}

const readRoadmap = (row) => ({
  id: row.id,
  name: row.name,
  ...{ parts: [], paths: [], ...safeJsonParse(row.about_json, {}) },
  ...(row.project_id ? { projectId: row.project_id } : {}),
  createdAt: Number(row.created_at),
});

const readStep = (row) => ({
  ...safeJsonParse(row.listed_json, {}),
  number: Number(row.number),
  work: safeJsonParse(row.work_json, null),
  isLookedUp: row.looked_at !== null,
  ...(row.paper_id ? { paperId: row.paper_id } : {}),
  ...(row.done === null ? {} : { done: Boolean(row.done) }),
  ...(row.skipped ? { isSkipped: true } : {}),
});

const readToken = (row) => ({
  token: row.token,
  ownerId: row.owner_id,
  scope: row.scope,
  paperId: row.paper_id || null,
  createdAt: Number(row.created_at) || 0,
});

function readNote(row) {
  const kept = safeJsonParse(row.place_json, null);
  const place = cleanNotePlace(kept);
  return {
    id: row.id,
    paperId: row.paper_id,
    quote: row.quote,
    note: row.note,
    ...(place ? { place } : typeof kept?.wasIn === 'string' ? { wasIn: kept.wasIn } : {}),
    ...safeJsonParse(row.meta_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const readResearch = (row) => ({
  id: row.id,
  question: row.question,
  paperId: row.paper_id ?? undefined,
  projectId: row.project_id ?? undefined,
  createdAt: Number(row.created_at),
  result: safeJsonParse(row.result_json, null),
  isDone: Boolean(row.result_json),
  added: safeJsonParse(row.added_json, {}),
  work: safeJsonParse(row.work_json, null),
});

const readReference = (row) => ({
  workId: row.work_id ?? undefined,
  work: safeJsonParse(row.work_json, null),
  isLookedUp: row.looked_at !== null,
  isDetailed: row.detailed_at !== null,
  ...(row.stars !== null && { stars: Number(row.stars), why: row.why || undefined, ratedBy: row.rated_by ?? undefined }),
});

const readPick = (row) => ({
  paperId: row.paper_id,
  key: row.ref_key,
  place: Number(row.place),
  entry: row.entry,
  work: safeJsonParse(row.work_json, null),
  ...(row.stars !== null && { stars: Number(row.stars) }),
  ...(row.done !== null && { done: Boolean(row.done) }),
  pickedAt: Number(row.picked_at),
});

const readFilm = (row) => ({
  film: safeJsonParse(row?.film_json, null),
  work: safeJsonParse(row?.work_json, null),
  isBusy: row?.busy_until > Date.now(),
});

const readLab = (row) => ({ lab: row.lab, readAt: row.read_at, heardAt: row.heard_at });

function readExchange(row) {
  return {
    id: row.id,
    model: row.model,
    question: row.question,
    answer: row.answer,
    ...(row.paper_id ? { paperId: row.paper_id } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    ...(row.segment_index !== null ? { segmentIndex: Number(row.segment_index) } : {}),
    ...(row.place_label ? { placeLabel: row.place_label } : {}),
    ...(row.quote ? { quote: row.quote } : {}),
    ...(row.sources_json ? { sources: safeJsonParse(row.sources_json, []) } : {}),
    createdAt: row.created_at,
  };
}

const isTime = (n) => Number.isFinite(n) && n > 0;

function readCall(row) {
  const { summary = '', turns = [], findings = [], endedAt, edition } = safeJsonParse(row.body_json, {});
  return {
    id: row.id,
    paperId: row.paper_id,
    startedAt: row.started_at,
    ...(endedAt ? { endedAt } : {}),
    updatedAt: row.updated_at,
    summary,
    turns,
    findings,
    ...(isLaterEdition(edition) ? { edition } : {}),
  };
}

// Everything about a paper except its text, which can be megabytes. `rev` says when the text was saved,
// so that a device can tell whether the copy it keeps is current. A text in KV leaves these three in D1.
const SUMMARY_COLUMNS = `id, owner_id, title, authors, venue, abstract, source_type, source_ref, page_count,
  estimated_duration_ms, progress_segment_index, position_json, shelf, rating,
  started_on, finished_on, tags_json, opened_at, published_on, created_at, updated_at,
  json_extract(body_json, '$.rev', '$.edition', '$.readBy') AS about_text`;

/** Goes up by one whenever a paper is read again */
const EDITION = "COALESCE(json_extract(body_json, '$.edition'), 1)";
const IS_EDITION = `${EDITION} = ?`;

const refOf = (row) => sourceRefOf({ title: row.title, sourceType: row.source_type, sourceRef: row.source_ref });

function aboutText(row) {
  const [rev, edition, readBy] = safeJsonParse(row.about_text, []);
  return { rev, edition, readBy };
}

const READ_FROM = new Set(['html', 'pdf', 'word', 'web']);
/** What a text was read from, and by which version of the app */
const cleanReadBy = (input) =>
  READ_FROM.has(input?.from) && Number.isInteger(input.version) && input.version > 0 ? { from: input.from, version: input.version } : null;

function paperSummary(row, { rev, edition, readBy } = aboutText(row)) {
  const paper = {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    authors: row.authors,
    venue: row.venue,
    abstract: row.abstract,
    sourceType: row.source_type,
    sourceRef: refOf(row),
    pageCount: Number(row.page_count) || 1,
    estimatedDurationMs: Number(row.estimated_duration_ms) || 0,
    progressSegmentIndex: Number(row.progress_segment_index) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    textRev: Number(rev) || 0,
    ...(isLaterEdition(edition) ? { edition } : {}),
    ...(cleanReadBy(readBy) ? { readBy: cleanReadBy(readBy) } : {}),
  };
  const position = cleanPosition(safeJsonParse(row.position_json, null));
  if (position) paper.position = position;
  if (row.shelf) paper.shelf = row.shelf;
  if (row.rating !== null && row.rating !== undefined) paper.rating = Number(row.rating);
  if (row.started_on) paper.startedOn = row.started_on;
  if (row.finished_on) paper.finishedOn = row.finished_on;
  if (row.opened_at) paper.openedAt = Number(row.opened_at);
  if (typeof row.published_on === 'string') paper.publishedOn = row.published_on;
  if (row.tags_json) {
    const tags = safeJsonParse(row.tags_json, null);
    if (Array.isArray(tags)) paper.tags = tags;
  }
  return paper;
}

/** A table's text as the app sends it, or null when it couldn't be read or isn't one */
function cleanTable(table) {
  const isText = (row) => Array.isArray(row) && row.every((cell) => typeof cell === 'string');
  if (!Array.isArray(table?.rows) || !table.rows.every(isText)) return null;
  const { rows, notes, rowBands } = table;
  return {
    rows,
    headers: (Array.isArray(table.headers) ? table.headers : []).filter((n) => Number.isInteger(n) && n >= 0 && n < rows.length),
    ...(typeof notes === 'string' ? { notes } : {}),
    ...(Array.isArray(rowBands) && rowBands.length === rows.length ? { rowBands } : {}),
  };
}

/** What a paper says, in the form in which it is kept */
function textFrom(input) {
  const list = (value) => (Array.isArray(value) ? value : []);
  const readBy = cleanReadBy(input.readBy);
  return {
    ...(readBy ? { readBy } : {}),
    chapters: list(input.chapters),
    symbolRegistry: list(input.symbolRegistry),
    pronunciationGlossary: list(input.pronunciationGlossary),
    segments: list(input.segments),
    ...(Array.isArray(input.unread) ? { unread: input.unread } : {}),
  };
}

/** The text of a paper from its row, or from KV when it is a long one */
async function readBody(row, blobs) {
  const inRow = safeJsonParse(row.body_json, {});
  if (!row.body_in_kv) return inRow;
  return safeJsonParse(await blobs.get(paperBodyKvKey(row.owner_id, row.id, inRow.edition), 'text'), {});
}

async function hydratePaperRow(row, blobs) {
  const body = await readBody(row, blobs);
  // KV can answer with an older text for a minute, so what is said about it comes from the text itself
  return { ...paperSummary(row, body), ...textFrom(body) };
}

const isDay = (value) => typeof value === 'string' && DAY_RE.test(value);
/** What a reader can set and clear: its column, what is allowed, and what they are told otherwise */
const READING_FIELDS = {
  shelf: ['shelf', (value) => VALID_SHELVES.has(value), 'Invalid shelf value.'],
  rating: ['rating', (value) => VALID_RATINGS.has(value), 'Rating must be 0.5 to 5 in halves.'],
  startedOn: ['started_on', isDay, 'Invalid startedOn date.'],
  finishedOn: ['finished_on', isDay, 'Invalid finishedOn date.'],
};

/** With `ctx`, Cloudflare lets what nobody waits for finish after the answer */
export function createCloudflareStore(env, ctx) {
  const db = env.DB;
  if (!db) {
    throw new StoreError(503, 'D1 database (DB) is not bound.');
  }
  const blobs = env.BLOBS;
  if (!blobs) {
    throw new StoreError(503, 'Blob storage (BLOBS KV) is not bound.');
  }

  /** Takes away files that no row names any more. One that stays costs room and nothing else. */
  async function removeFiles(keys) {
    const failed = (await Promise.allSettled(keys.map((key) => blobs.delete(key)))).filter((r) => r.status === 'rejected');
    if (failed.length) console.error(`${failed.length} of ${keys.length} files could not be deleted:`, failed[0].reason);
  }

  async function requirePaperOwner(ownerId, paperId) {
    const row = await db
      .prepare(`SELECT id, owner_id, body_in_kv, ${EDITION} AS edition FROM papers WHERE id = ?`)
      .bind(paperId)
      .first();
    if (!row || row.owner_id !== ownerId) {
      throw new StoreError(404, 'Paper not found in your library.');
    }
    return row;
  }

  async function placeOf(ownerId, paperId) {
    const row = await withNewColumns(db, () =>
      db
        .prepare(`SELECT position_json, ${EDITION} AS edition FROM papers WHERE id = ? AND owner_id = ?`)
        .bind(sanitizeId(paperId, 'paper ID'), ownerId)
        .first()
    );
    if (!row) throw new StoreError(404, 'Paper not found in your library.');
    return { position: cleanPosition(safeJsonParse(row.position_json, null)), edition: Number(row.edition) };
  }

  /** Puts a long text in KV and gives what goes in the paper's row. */
  async function keepBody(ownerId, paperId, body, alwaysInKv = false) {
    const text = JSON.stringify(body);
    const size = new TextEncoder().encode(text).byteLength;
    if (size > MAX_PAPER_BODY_BYTES) throw new StoreError(413, 'Compiled paper exceeds maximum supported size.');
    if (!alwaysInKv && size <= D1_BODY_THRESHOLD_BYTES) return { bodyInKv: 0, bodyJson: text };
    await blobs.put(paperBodyKvKey(ownerId, paperId, body.edition), text);
    const { rev, edition, readBy } = body;
    return { bodyInKv: 1, bodyJson: JSON.stringify({ rev, edition, readBy }) };
  }

  /**
   * Takes places from one edition of a paper to a later one: from devices that still show the old text, or had
   * no signal when it was read again. Null when both are the same, or when that can't be told any more.
   */
  async function moverBetween(ownerId, paperId, from, to) {
    if (from >= to) return null;
    const steps = await Promise.all(Array.from({ length: to - from }, (_, i) => blobs.get(movesKvKey(ownerId, paperId, from + i), 'text')));
    const moves = steps.map((text) => safeJsonParse(text, null));
    return moves.every(Boolean) ? through(moves.map(mover)) : null;
  }

  /** The same for a place that was measured in `edition`, up to the text that the paper has now */
  async function moverToNow(ownerId, paperId, edition) {
    const row = await requirePaperOwner(ownerId, paperId);
    return moverBetween(ownerId, paperId, edition, Number(row.edition));
  }

  async function requireProject(ownerId, projectId) {
    const row = await db
      .prepare('SELECT * FROM projects WHERE id = ? AND owner_id = ?')
      .bind(sanitizeId(projectId, 'project ID'), ownerId)
      .first();
    if (!row) throw new StoreError(404, 'This project no longer exists.');
    return row;
  }

  async function requireRoadmap(ownerId, roadmapId) {
    const row = await db.prepare('SELECT * FROM roadmaps WHERE id = ? AND owner_id = ?').bind(sanitizeId(roadmapId, 'roadmap ID'), ownerId).first();
    if (!row) throw new StoreError(404, 'This roadmap no longer exists.');
    return row;
  }

  const touchProject = (projectId) =>
    db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').bind(Date.now(), projectId);

  /** For anything saved on a paper: the projects it is in changed too. */
  const touchProjectsOf = (paperId) =>
    db
      .prepare('UPDATE projects SET updated_at = ? WHERE id IN (SELECT project_id FROM project_papers WHERE paper_id = ?)')
      .bind(Date.now(), paperId);

  return {
    /* ----------------------------------------------------------- Papers */

    async listPapersForOwner(ownerId) {
      const { results } = await db
        .prepare('SELECT * FROM papers WHERE owner_id = ? ORDER BY updated_at DESC, created_at DESC')
        .bind(ownerId)
        .all();
      return Promise.all(results.map((row) => hydratePaperRow(row, blobs)));
    },

    /** The library without the papers' texts: one D1 query and no KV reads. */
    async listPaperSummaries(ownerId) {
      const { results } = await withNewColumns(db, () =>
        db
          .prepare(`SELECT ${SUMMARY_COLUMNS} FROM papers WHERE owner_id = ? ORDER BY updated_at DESC, created_at DESC`)
          .bind(ownerId)
          .all()
      );
      return results.map((row) => paperSummary(row));
    },

    async getPapersById(ownerId, paperIds) {
      if (paperIds.length > MAX_PAPERS_PER_REQUEST) {
        throw new StoreError(400, `Ask for up to ${MAX_PAPERS_PER_REQUEST} papers at a time.`);
      }
      const ids = paperIds.map((id) => sanitizeId(id, 'paper ID'));
      if (ids.length === 0) return [];
      const { results } = await db
        .prepare(`SELECT * FROM papers WHERE owner_id = ? AND id IN (${ids.map(() => '?').join(', ')})`)
        .bind(ownerId, ...ids)
        .all();
      return Promise.all(results.map((row) => hydratePaperRow(row, blobs)));
    },

    async getLatestPaper(ownerId) {
      const row = await db
        .prepare('SELECT * FROM papers WHERE owner_id = ? ORDER BY updated_at DESC, created_at DESC LIMIT 1')
        .bind(ownerId)
        .first();
      return row ? hydratePaperRow(row, blobs) : null;
    },

    async ownsPaper(ownerId, paperId) {
      const row = await db.prepare('SELECT owner_id FROM papers WHERE id = ?').bind(paperId).first();
      return row?.owner_id === ownerId;
    },

    async savePaper(ownerId, input) {
      if (!input || typeof input !== 'object') {
        throw new StoreError(400, 'Missing paper payload.');
      }
      const id = sanitizeId(input.id, 'paper ID');
      const existing = await db.prepare('SELECT owner_id FROM papers WHERE id = ?').bind(id).first();
      if (existing && existing.owner_id !== ownerId) {
        throw new StoreError(403, 'Cannot overwrite another account paper.');
      }

      const title = String(input.title || '').trim().slice(0, 400);
      if (!title) throw new StoreError(400, 'Paper title is required.');
      const authors = String(input.authors || '').slice(0, 600);
      const venue = String(input.venue || '').slice(0, 200);
      const abstract = String(input.abstract || '').slice(0, 4000);
      const sourceType = VALID_SOURCE_TYPES.has(input.sourceType) ? input.sourceType : 'pdf';
      const sourceRef = String(input.sourceRef || '').slice(0, 300);
      const pageCount = Math.min(2000, Math.max(1, Math.round(Number(input.pageCount) || 1)));
      const estimatedDurationMs = Math.min(36_000_000, Math.max(0, Math.round(Number(input.estimatedDurationMs) || 0)));
      const progressSegmentIndex = Math.min(10_000, Math.max(0, Math.round(Number(input.progressSegmentIndex) || 0)));
      const now = Date.now();
      const createdAt = Math.max(1, Math.round(Number(input.createdAt) || now));
      const updatedAt = Math.max(createdAt, Math.round(Number(input.updatedAt) || now));

      const shelf = input.shelf && VALID_SHELVES.has(input.shelf) ? input.shelf : null;
      const rating = input.rating !== undefined && VALID_RATINGS.has(Number(input.rating)) ? Number(input.rating) : null;
      const startedOn = typeof input.startedOn === 'string' && DAY_RE.test(input.startedOn) ? input.startedOn : null;
      const finishedOn = typeof input.finishedOn === 'string' && DAY_RE.test(input.finishedOn) ? input.finishedOn : null;
      const publishedOn = typeof input.publishedOn === 'string' && PUBLISHED_RE.test(input.publishedOn) ? input.publishedOn : null;
      let tagsJson = null;
      if (Array.isArray(input.tags)) {
        const cleanTags = input.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20);
        tagsJson = JSON.stringify(cleanTags);
      }

      const body = { rev: now, ...textFrom(input) };
      const { bodyInKv, bodyJson } = await keepBody(ownerId, id, body);

      const insert = db
        .prepare(
          `INSERT INTO papers (
            id, owner_id, title, authors, venue, abstract,
            source_type, source_ref, page_count, estimated_duration_ms, progress_segment_index,
            shelf, rating, started_on, finished_on, tags_json, published_on,
            body_in_kv, body_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            authors = excluded.authors,
            venue = excluded.venue,
            abstract = excluded.abstract,
            page_count = excluded.page_count,
            estimated_duration_ms = excluded.estimated_duration_ms,
            shelf = excluded.shelf,
            rating = excluded.rating,
            started_on = excluded.started_on,
            finished_on = excluded.finished_on,
            tags_json = excluded.tags_json,
            published_on = COALESCE(excluded.published_on, papers.published_on),
            body_in_kv = excluded.body_in_kv,
            body_json = excluded.body_json,
            updated_at = MAX(papers.updated_at, excluded.updated_at)`
        )
        .bind(
          id,
          ownerId,
          title,
          authors,
          venue,
          abstract,
          sourceType,
          sourceRef,
          pageCount,
          estimatedDurationMs,
          progressSegmentIndex,
          shelf,
          rating,
          startedOn,
          finishedOn,
          tagsJson,
          publishedOn,
          bodyInKv,
          bodyJson,
          createdAt,
          updatedAt
        );
      await withNewColumns(db, () => insert.run());

      const row = await withNewColumns(db, () =>
        db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM papers WHERE id = ?`).bind(id).first()
      );
      return paperSummary(row);
    },

    /** Adds the text of tables to a paper that was saved before tables were read. The rest of it stays as it is. */
    async saveTables(ownerId, paperId, input) {
      const row = await db
        .prepare('SELECT * FROM papers WHERE id = ? AND owner_id = ?')
        .bind(sanitizeId(paperId, 'paper ID'), ownerId)
        .first();
      if (!row) throw new StoreError(404, 'Paper not found.');
      const tables = new Map((Array.isArray(input?.tables) ? input.tables : []).map((t) => [t?.id, cleanTable(t?.table)]));
      const body = await readBody(row, blobs);
      if (!Array.isArray(body.segments)) throw new StoreError(409, 'The text of this paper is not ready.');
      if (editionOf(body) !== editionOf(input)) throw new StoreError(409, 'This paper has been read again since.');
      const rev = Date.now();
      const segments = body.segments.map((s) =>
        tables.has(s.id) && (s.type === 'table' || s.type === 'figure') ? { ...s, table: tables.get(s.id) } : s
      );
      const { bodyInKv, bodyJson } = await keepBody(ownerId, paperId, { ...body, rev, segments }, Boolean(row.body_in_kv));
      // Without a new time for the paper, since nobody read it just now
      await db
        .prepare('UPDATE papers SET body_in_kv = ?, body_json = ? WHERE id = ? AND owner_id = ?')
        .bind(bodyInKv, bodyJson, paperId, ownerId)
        .run();
      return { textRev: rev };
    },

    /** The number of a passage in the text that the paper has now, for one that was asked about in `edition` */
    async passageNow(ownerId, paper, edition, index) {
      const to = Number.isInteger(index) && (await moverBetween(ownerId, paper.id, editionOf({ edition }), editionOf(paper)));
      return to ? to.passage(index) : index;
    },

    /**
     * Gives a paper a new reading in place of its old one. `moves` says where the words went, and the reading
     * spot, notes, questions, calls and the film go along. All of it changes in one step, or nothing does.
     * What the reader keeps about the paper isn't touched: shelf, rating, dates, tags, projects and queue.
     */
    async readAgain(ownerId, paperId, input) {
      const { from, text, moves } = input ?? {};
      if (!isIndex(from, 1000) || !text?.segments?.length || moves?.from !== from) throw new StoreError(400, 'This reading could not be saved.');
      const title = String(text.title || '').trim().slice(0, 400);
      if (!title) throw new StoreError(400, 'Paper title is required.');
      const movesText = JSON.stringify(moves);
      if (movesText.length > MAX_MOVES_BYTES) throw new StoreError(413, 'Compiled paper exceeds maximum supported size.');
      const to = mover(moves);

      for (let attempt = 1; ; attempt++) {
        const row = await withNewColumns(db, () =>
          db
            .prepare(`SELECT *, ${EDITION} AS edition FROM papers WHERE id = ? AND owner_id = ?`)
            .bind(sanitizeId(paperId, 'paper ID'), ownerId)
            .first()
        );
        if (!row) throw new StoreError(404, 'Paper not found in your library.');
        if (Number(row.edition) !== from) throw new StoreError(409, 'This paper was read again on another device just now.');
        const { film, work, isBusy } = await this.getFilm(ownerId, paperId);
        if (isBusy) throw new StoreError(409, 'The film of this paper is being made right now. Read the paper again when it is ready.');

        const rev = Date.now();
        const body = { rev, ...textFrom(text), edition: from + 1 };
        await blobs.put(movesKvKey(ownerId, paperId, from), movesText);
        const { bodyInKv, bodyJson } = await keepBody(ownerId, paperId, body);

        const old = await readBody(row, blobs);
        const nowFilm = film && movedFilm(film, to, old.segments ?? []);
        const position = to.position(
          cleanPosition(safeJsonParse(row.position_json, null)) ?? { segmentIndex: Number(row.progress_segment_index) || 0, word: 0, at: 0 }
        );
        const { changes, lost, ids } = await this.movedRecords(ownerId, paperId, to, from + 1);

        const shown = [...new Set([...body.segments.flatMap((s) => [s.assetKey, s.pageAssetKey]), ...(nowFilm ? picturesOfFilm(nowFilm) : [])].filter(Boolean))];
        const spoken = body.segments.map((s) => s.id);
        const isUnused = {
          paper_assets: ['asset_key NOT IN (SELECT value FROM json_each(?))', JSON.stringify(shown)],
          // The film's own recordings go by its beats, not by passages
          paper_audio: ["segment_id NOT LIKE 'film-%' AND segment_id NOT IN (SELECT value FROM json_each(?))", JSON.stringify(spoken)],
        };
        const unused = await Promise.all(
          Object.entries(isUnused).map(([table, [where, list]]) =>
            db.prepare(`SELECT kv_key FROM ${table} WHERE owner_id = ? AND paper_id = ? AND ${where}`).bind(ownerId, paperId, list).all()
          )
        );

        // If the reader read on or another device was first, none of these finds its paper as it was
        const same = `EXISTS (SELECT 1 FROM papers WHERE id = ? AND owner_id = ? AND ${IS_EDITION} AND position_json IS ?)`;
        const ifSame = [paperId, ownerId, from, row.position_json];
        const results = await db.batch([
          ...changes.map(({ table, set, id }) =>
            db
              .prepare(`UPDATE ${table} SET ${Object.keys(set).map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND owner_id = ? AND ${same}`)
              .bind(...Object.values(set), id, ownerId, ...ifSame)
          ),
          // The steps of a film that was begun are about the old text
          ...(nowFilm
            ? [db.prepare(`UPDATE paper_films SET film_json = ?, work_json = NULL WHERE paper_id = ? AND owner_id = ? AND ${same}`).bind(JSON.stringify(nowFilm), paperId, ownerId, ...ifSame)]
            : work
              ? [db.prepare(`DELETE FROM paper_films WHERE paper_id = ? AND owner_id = ? AND ${same}`).bind(paperId, ownerId, ...ifSame)]
              : []),
          ...Object.entries(isUnused).map(([table, [where, list]]) =>
            db.prepare(`DELETE FROM ${table} WHERE owner_id = ? AND paper_id = ? AND ${where} AND ${same}`).bind(ownerId, paperId, list, ...ifSame)
          ),
          touchProjectsOf(paperId),
          db
            .prepare(
              `UPDATE papers SET title = ?, authors = ?, venue = ?, abstract = ?, page_count = ?, estimated_duration_ms = ?,
                 published_on = COALESCE(NULLIF(published_on, ''), ?), progress_segment_index = ?, position_json = ?, body_in_kv = ?, body_json = ?
               WHERE id = ? AND owner_id = ? AND ${IS_EDITION} AND position_json IS ?`
            )
            .bind(
              title,
              String(text.authors || '').slice(0, 600),
              String(text.venue || '').slice(0, 200),
              String(text.abstract || '').slice(0, 4000),
              Math.min(2000, Math.max(1, Math.round(Number(text.pageCount) || 1))),
              Math.min(36_000_000, Math.max(0, Math.round(Number(text.estimatedDurationMs) || 0))),
              typeof text.publishedOn === 'string' && PUBLISHED_RE.test(text.publishedOn) ? text.publishedOn : null,
              position.segmentIndex,
              position.at ? JSON.stringify(position) : row.position_json,
              bodyInKv,
              bodyJson,
              ...ifSame
            ),
        ]);
        if (!results.at(-1).meta.changes) {
          if (attempt < MOST_ATTEMPTS) continue;
          throw new StoreError(409, 'The paper is in use on another device. Try again in a moment.');
        }

        // A note or question saved in these moments is still at its old place
        const late = await this.movedRecords(ownerId, paperId, to, from + 1, ids);
        if (late.changes.length) {
          await db.batch(
            late.changes.map(({ table, set, id }) =>
              db.prepare(`UPDATE ${table} SET ${Object.keys(set).map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND owner_id = ?`).bind(...Object.values(set), id, ownerId)
            )
          );
        }
        const summary = await db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM papers WHERE id = ?`).bind(paperId).first();
        const gone = [...unused.flatMap(({ results: rows }) => (rows || []).map((r) => r.kv_key)), ...(row.body_in_kv ? [paperBodyKvKey(ownerId, paperId, from)] : [])];
        return {
          answer: { paper: paperSummary(summary), lostNotes: lost + late.lost, lostFilm: Boolean(work) },
          /** Takes away what only the old text used. Nothing waits for it. */
          cleanUp: () => removeFiles(gone),
        };
      }
    },

    /** The notes, questions and calls that name places in a paper, as they are to be stored after it was read again. */
    async movedRecords(ownerId, paperId, to, edition, known = new Set()) {
      const all = async (table, columns) =>
        (await db.prepare(`SELECT * FROM ${table} WHERE owner_id = ? AND (paper_id = ? OR instr(${columns}, ?) > 0)`).bind(ownerId, paperId, paperId).all()).results
          .filter((row) => !known.has(row.id));
      const [notes, exchanges, calls] = await Promise.all([all('paper_notes', 'meta_json'), all('exchanges', 'sources_json'), all('calls', 'body_json')]);
      const changes = [];
      const change = (table, row, next) => {
        const set = Object.fromEntries(Object.entries(next).filter(([column, value]) => value !== row[column]));
        if (Object.keys(set).length) changes.push({ table, id: row.id, set });
      };
      let lost = 0;
      for (const row of notes) {
        const isHere = row.paper_id === paperId;
        const place = isHere && cleanNotePlace(safeJsonParse(row.place_json, null));
        const next = place ? movedPlace(place, to) : null;
        const meta = safeJsonParse(row.meta_json, null);
        // The answers to a note stand with it
        if (next?.wasIn !== undefined && !meta?.replyTo) lost += 1;
        change('paper_notes', row, {
          ...(next ? { place_json: JSON.stringify(next) } : {}),
          ...(isHere ? { note: movedText(row.note, to) } : {}),
          ...(meta?.sources ? { meta_json: JSON.stringify({ ...meta, sources: movedSources(meta.sources, paperId, to) }) } : {}),
        });
      }
      for (const row of exchanges) {
        const isHere = row.paper_id === paperId;
        const sources = safeJsonParse(row.sources_json, null);
        change('exchanges', row, {
          ...(isHere && row.segment_index !== null ? { segment_index: to.passage(Number(row.segment_index)) } : {}),
          ...(isHere ? { answer: movedText(row.answer, to) } : {}),
          ...(Array.isArray(sources) ? { sources_json: JSON.stringify(movedSources(sources, paperId, to)) } : {}),
        });
      }
      for (const row of calls) {
        const call = safeJsonParse(row.body_json, null);
        if (!Array.isArray(call?.turns) || !Array.isArray(call.findings)) continue;
        const isHere = row.paper_id === paperId;
        const next = movedCall(call, paperId, to, isHere);
        change('calls', row, { body_json: JSON.stringify(isHere ? { ...next, edition } : next) });
      }
      return { changes, lost, ids: new Set([...notes, ...exchanges, ...calls].map((row) => row.id)) };
    },

    /**
     * Keeps the reader's place. One that is older than the saved one is ignored, so a device that was
     * offline can't undo what was read elsewhere since. The answer says whether it was kept, with which time, and the
     * place that was there before, so that a device finds out when another one was used in the meantime.
     */
    async updatePaperProgress(ownerId, paperId, input) {
      const sent = cleanPosition(input?.position);
      if (!sent) throw new StoreError(400, 'This is not a place in a paper.');
      for (let attempt = 1; ; attempt++) {
        const { position: before, edition } = await placeOf(ownerId, paperId);
        const isOld = editionOf(sent) < edition;
        const to = isOld && (await moverBetween(ownerId, paperId, editionOf(sent), edition));
        // A place in a text that can't be compared any more. Kept as it is, it would be somewhere else.
        if (isOld && !to) return { kept: false, at: sent.at, before };
        const position = to ? to.position(sent) : sent;
        const { meta } = await db
          .prepare(
            `UPDATE papers SET progress_segment_index = ?, position_json = ?, updated_at = MAX(updated_at, ?)
             WHERE id = ? AND owner_id = ? AND COALESCE(json_extract(position_json, '$.at'), 0) <= ? AND ${IS_EDITION}`
          )
          .bind(position.segmentIndex, JSON.stringify(position), Date.now(), paperId, ownerId, position.at, edition)
          .run();
        const kept = (before?.at ?? 0) <= position.at;
        // It was read again at this very moment, so the place has to go along
        if (kept && !meta.changes && attempt < MOST_ATTEMPTS) continue;
        return { kept, at: position.at, before, ...(to ? { position } : {}) };
      }
    },

    /** The reader's place in one paper, or null before the first one was kept */
    async getPosition(ownerId, paperId) {
      return (await placeOf(ownerId, paperId)).position;
    },

    async updatePaperReading(ownerId, paperId, patch) {
      sanitizeId(paperId, 'paper ID');
      await requirePaperOwner(ownerId, paperId);
      if (!patch || typeof patch !== 'object') {
        throw new StoreError(400, 'Invalid reading patch.');
      }

      const sets = [];
      const values = [];

      for (const [field, [column, isValid, refusal]] of Object.entries(READING_FIELDS)) {
        if (!(field in patch)) continue;
        if (patch[field] !== null && !isValid(patch[field])) throw new StoreError(400, refusal);
        sets.push(`${column} = ?`);
        values.push(patch[field]);
      }
      if ('tags' in patch) {
        if (patch.tags === null) {
          sets.push('tags_json = NULL');
        } else if (Array.isArray(patch.tags) && patch.tags.length <= 20) {
          const clean = patch.tags.map((t) => {
            if (typeof t !== 'string') throw new StoreError(400, 'Tags must be strings.');
            return t;
          });
          if (clean.join('').length > 800) {
            throw new StoreError(400, 'Tags exceed maximum length.');
          }
          sets.push('tags_json = ?');
          values.push(JSON.stringify(clean));
        } else {
          throw new StoreError(400, 'Tags must be an array of up to 20 strings.');
        }
      }

      if ('openedAt' in patch) {
        if (!Number.isInteger(patch.openedAt) || patch.openedAt <= 0) throw new StoreError(400, 'Invalid openedAt time.');
        // Another device may have opened it later, and sent that first
        sets.push('opened_at = MAX(COALESCE(opened_at, 0), ?)');
        values.push(Math.min(patch.openedAt, Date.now() + CLOCK_DRIFT_MS));
      }
      if ('publishedOn' in patch) {
        if (typeof patch.publishedOn !== 'string' || !PUBLISHED_RE.test(patch.publishedOn)) {
          throw new StoreError(400, 'Invalid publishedOn date.');
        }
        sets.push('published_on = ?');
        values.push(patch.publishedOn);
      }

      if (sets.length === 0) return { updated: false };
      values.push(paperId, ownerId);
      await withNewColumns(db, () =>
        db
          .prepare(`UPDATE papers SET ${sets.join(', ')} WHERE id = ? AND owner_id = ?`)
          .bind(...values)
          .run()
      );
      return { updated: true };
    },

    /** Deletes a paper. Its files go with `cleanUp`, once the library has let go of it, and nothing waits for that. */
    async deletePaperCascade(ownerId, paperId) {
      sanitizeId(paperId, 'paper ID');
      const { body_in_kv: inKv, edition } = await requirePaperOwner(ownerId, paperId);
      const deleteFrom = (table, answer = '') => db.prepare(`DELETE FROM ${table} WHERE owner_id = ? AND paper_id = ?${answer}`).bind(ownerId, paperId);
      const [assets, audio] = await db.batch([
        ...['paper_assets', 'paper_audio'].map((table) => deleteFrom(table, ' RETURNING kv_key')),
        touchProjectsOf(paperId),
        ...OF_A_PAPER.map((table) => deleteFrom(table)),
        db.prepare('DELETE FROM papers WHERE id = ? AND owner_id = ?').bind(paperId, ownerId),
      ]);
      const keys = [
        ...(inKv ? [paperBodyKvKey(ownerId, paperId, Number(edition))] : []),
        ...Array.from({ length: Number(edition) - 1 }, (_, i) => movesKvKey(ownerId, paperId, i + 1)),
        ...[...assets.results, ...audio.results].map((row) => row.kv_key),
        originalKvKey(ownerId, paperId),
      ];
      return { cleanUp: () => removeFiles(keys) };
    },

    /* ----------------------------------------------------------- Assets */

    async saveAsset(ownerId, paperId, assetKey, input) {
      sanitizeId(paperId, 'paper ID');
      sanitizeId(assetKey, 'asset key');
      await requirePaperOwner(ownerId, paperId);

      const kind = VALID_ASSET_KINDS.has(input.kind) ? input.kind : 'figure';
      const pageNumber = Math.min(2000, Math.max(1, Math.round(Number(input.pageNumber) || 1)));
      const width = Math.min(8192, Math.max(1, Math.round(Number(input.width) || 1)));
      const height = Math.min(8192, Math.max(1, Math.round(Number(input.height) || 1)));
      const createdAt = Math.max(1, Math.round(Number(input.createdAt) || Date.now()));

      let mimeType = String(input.mimeType || '').toLowerCase();
      const { bytes } = input;
      if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
      if (!VALID_IMAGE_MIMES.has(mimeType) || !(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
        throw new StoreError(400, 'Invalid image asset payload.');
      }
      if (bytes.byteLength > MAX_ASSET_BYTES) {
        throw new StoreError(413, 'Asset image exceeds maximum size.');
      }

      const key = assetKvKey(ownerId, paperId, assetKey);
      await blobs.put(key, bytes);

      await db
        .prepare(
          `INSERT INTO paper_assets (
            paper_id, asset_key, owner_id, kind, page_number, mime_type, width, height, kv_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(paper_id, asset_key) DO UPDATE SET
            kind = excluded.kind,
            page_number = excluded.page_number,
            mime_type = excluded.mime_type,
            width = excluded.width,
            height = excluded.height,
            kv_key = excluded.kv_key`
        )
        .bind(paperId, assetKey, ownerId, kind, pageNumber, mimeType, width, height, key, createdAt)
        .run();

      return { assetKey, kind, pageNumber, mimeType, width, height, createdAt };
    },

    async listAssetsForPaper(ownerId, paperId, urlForKey) {
      const { results } = await db
        .prepare('SELECT * FROM paper_assets WHERE owner_id = ? AND paper_id = ?')
        .bind(ownerId, paperId)
        .all();
      const assets = {};
      for (const row of results) {
        assets[row.asset_key] = {
          id: `${row.paper_id}__${row.asset_key}`,
          ownerId: row.owner_id,
          paperId: row.paper_id,
          assetKey: row.asset_key,
          kind: row.kind,
          pageNumber: Number(row.page_number) || 1,
          dataUrl: urlForKey
            ? urlForKey(row.asset_key)
            : `/api/papers/${encodeURIComponent(row.paper_id)}/assets/${encodeURIComponent(row.asset_key)}`,
          width: Number(row.width) || 1,
          height: Number(row.height) || 1,
          createdAt: row.created_at,
        };
      }
      return assets;
    },

    async getAssetBinary(ownerId, paperId, assetKey) {
      const meta = await db
        .prepare('SELECT * FROM paper_assets WHERE owner_id = ? AND paper_id = ? AND asset_key = ?')
        .bind(ownerId, paperId, assetKey)
        .first();
      if (!meta) return null;
      const buffer = await blobs.get(meta.kv_key, 'arrayBuffer');
      if (!buffer) return null;
      return {
        mimeType: meta.mime_type || 'image/jpeg',
        buffer,
        meta,
      };
    },

    /* ----------------------------------------------------------- Audio */

    /** What is stored for each passage, without the sound itself: one D1 query and no KV reads. */
    async listAudioForPaper(ownerId, paperId, voiceId) {
      const { results } = await db
        .prepare('SELECT * FROM paper_audio WHERE owner_id = ? AND paper_id = ? AND voice_id = ?')
        .bind(ownerId, paperId, voiceId)
        .all();
      const map = {};
      for (const row of results) {
        map[row.segment_id] = {
          id: row.id,
          ownerId: row.owner_id,
          paperId: row.paper_id,
          segmentId: row.segment_id,
          voiceId: row.voice_id,
          modelId: row.model_id,
          mimeType: row.mime_type,
          audioBase64: '',
          durationMs: Number(row.duration_ms) || 0,
          wordTimings: safeJsonParse(row.word_timings_json, []),
          createdAt: row.created_at,
        };
      }
      return map;
    },

    async getAudioClip(ownerId, paperId, audioId) {
      const row = await db
        .prepare('SELECT kv_key FROM paper_audio WHERE id = ? AND owner_id = ? AND paper_id = ?')
        .bind(audioId, ownerId, paperId)
        .first();
      return row ? blobs.get(row.kv_key, 'text') : null;
    },

    async saveAudioChunk(ownerId, record) {
      if (!record || typeof record !== 'object') {
        throw new StoreError(400, 'Missing audio payload.');
      }
      const paperId = sanitizeId(record.paperId, 'paper ID');
      const segmentId = sanitizeId(record.segmentId, 'segment ID');
      const voiceId = sanitizeId(record.voiceId, 'voice ID');
      const modelId = sanitizeId(record.modelId || 'default', 'model ID');
      await requirePaperOwner(ownerId, paperId);

      const mimeType = String(record.mimeType || 'audio/mpeg').toLowerCase();
      if (!VALID_AUDIO_MIMES.has(mimeType)) {
        throw new StoreError(400, 'Unsupported audio MIME type.');
      }
      const audioBase64 = String(record.audioBase64 || '');
      if (!audioBase64 || audioBase64.length > MAX_AUDIO_BASE64_CHARS) {
        throw new StoreError(400, 'Invalid audio payload size.');
      }
      const durationMs = Math.min(600_000, Math.max(100, Math.round(Number(record.durationMs) || 1000)));
      const wordTimings = Array.isArray(record.wordTimings) ? record.wordTimings.slice(0, 2000) : [];
      const createdAt = Math.max(1, Math.round(Number(record.createdAt) || Date.now()));

      const id = `${paperId}__${segmentId}__${voiceId}__${modelId}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      const key = audioKvKey(ownerId, id);
      await blobs.put(key, audioBase64);

      await db
        .prepare(
          `INSERT INTO paper_audio (
            id, owner_id, paper_id, segment_id, voice_id, model_id,
            mime_type, duration_ms, word_timings_json, kv_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            mime_type = excluded.mime_type,
            duration_ms = excluded.duration_ms,
            word_timings_json = excluded.word_timings_json,
            kv_key = excluded.kv_key`
        )
        .bind(
          id,
          ownerId,
          paperId,
          segmentId,
          voiceId,
          modelId,
          mimeType,
          durationMs,
          JSON.stringify(wordTimings),
          key,
          createdAt
        )
        .run();

      return { id };
    },

    /* ----------------------------------------------------------- Reading Goals */

    async getReadingGoals(ownerId) {
      const { results } = await db
        .prepare('SELECT year, target FROM reading_goals WHERE owner_id = ?')
        .bind(ownerId)
        .all();
      const goals = {};
      for (const row of results) {
        goals[Number(row.year)] = Number(row.target);
      }
      return goals;
    },

    async saveReadingGoal(ownerId, year, target) {
      const y = Math.round(Number(year));
      const t = Math.round(Number(target));
      if (!Number.isInteger(y) || y < 2000 || y > 2200) {
        throw new StoreError(400, 'Year must be between 2000 and 2200.');
      }
      if (!Number.isInteger(t) || t < 1 || t > 1000) {
        throw new StoreError(400, 'Reading goal target must be between 1 and 1000.');
      }
      await db
        .prepare(
          `INSERT INTO reading_goals (owner_id, year, target, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(owner_id, year) DO UPDATE SET target = excluded.target, updated_at = excluded.updated_at`
        )
        .bind(ownerId, y, t, Date.now())
        .run();
      return { year: y, target: t };
    },

    /* ----------------------------------------------------------- Queue */

    async getQueue(ownerId) {
      const row = await db
        .prepare('SELECT paper_ids_json FROM queues WHERE owner_id = ?')
        .bind(ownerId)
        .first();
      return safeJsonParse(row?.paper_ids_json, []);
    },

    async saveQueue(ownerId, paperIds) {
      if (!Array.isArray(paperIds) || paperIds.length > 100) {
        throw new StoreError(400, 'Queue must contain up to 100 paper IDs.');
      }
      const clean = paperIds.map((id) => sanitizeId(id, 'paper ID'));
      await db
        .prepare(
          `INSERT INTO queues (owner_id, paper_ids_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(owner_id) DO UPDATE SET paper_ids_json = excluded.paper_ids_json, updated_at = excluded.updated_at`
        )
        .bind(ownerId, JSON.stringify(clean), Date.now())
        .run();
      return { paperIds: clean };
    },

    /* ----------------------------------------------------------- Followed Topics */

    async getTopics(ownerId) {
      const row = await db
        .prepare('SELECT topics_json FROM followed_topics WHERE owner_id = ?')
        .bind(ownerId)
        .first();
      if (!row) return null;
      return safeJsonParse(row.topics_json, []);
    },

    async saveTopics(ownerId, topics) {
      if (!Array.isArray(topics) || topics.length > 20) {
        throw new StoreError(400, 'Followed topics must contain up to 20 entries.');
      }
      const clean = topics.map((t) => {
        if (typeof t !== 'string') throw new StoreError(400, 'Topics must be strings.');
        return t;
      });
      if (clean.join('').length > 1200) {
        throw new StoreError(400, 'Followed topics exceed maximum length.');
      }
      await db
        .prepare(
          `INSERT INTO followed_topics (owner_id, topics_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(owner_id) DO UPDATE SET topics_json = excluded.topics_json, updated_at = excluded.updated_at`
        )
        .bind(ownerId, JSON.stringify(clean), Date.now())
        .run();
      return { topics: clean };
    },

    /* ----------------------------------------------- Followed Journals and Authors */

    async getFollowing(ownerId) {
      const row = await db
        .prepare('SELECT journals_json, authors_json FROM followed_sources WHERE owner_id = ?')
        .bind(ownerId)
        .first();
      if (!row) return null;
      return { journals: safeJsonParse(row.journals_json, []), authors: safeJsonParse(row.authors_json, []) };
    },

    async saveFollowing(ownerId, following) {
      const { journals, authors } = following ?? {};
      for (const list of [journals, authors]) {
        if (!Array.isArray(list) || list.length > MOST_FOLLOWED || list.some((item) => typeof item?.name !== 'string')) {
          throw new StoreError(400, `Send up to ${MOST_FOLLOWED} journals and ${MOST_FOLLOWED} authors, each with a name.`);
        }
      }
      const [journalsJson, authorsJson] = [journals, authors].map((list) => JSON.stringify(list));
      if (journalsJson.length + authorsJson.length > MOST_FOLLOWED_BYTES) {
        throw new StoreError(400, 'Followed journals and authors exceed maximum length.');
      }
      await db
        .prepare(
          `INSERT INTO followed_sources (owner_id, journals_json, authors_json, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(owner_id) DO UPDATE SET journals_json = excluded.journals_json, authors_json = excluded.authors_json, updated_at = excluded.updated_at`
        )
        .bind(ownerId, journalsJson, authorsJson, Date.now())
        .run();
      return { following: { journals, authors } };
    },

    /* ----------------------------------------------------------- Projects */

    async listProjects(ownerId) {
      const [projects, members] = await Promise.all([
        db.prepare('SELECT * FROM projects WHERE owner_id = ? ORDER BY updated_at DESC').bind(ownerId).all(),
        db
          .prepare('SELECT project_id, paper_id, added_at FROM project_papers WHERE owner_id = ? ORDER BY added_at DESC')
          .bind(ownerId)
          .all(),
      ]);
      return projects.results.map((row) => {
        const inside = members.results.filter((m) => m.project_id === row.id);
        return {
          id: row.id,
          name: row.name,
          paperIds: inside.map((m) => m.paper_id),
          addedAt: Object.fromEntries(inside.map((m) => [m.paper_id, m.added_at])),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      });
    },

    async createProject(ownerId, input) {
      const id = sanitizeId(input?.id, 'project ID');
      const name = cleanProjectName(input?.name);
      const now = Date.now();
      const existing = await db.prepare('SELECT id FROM projects WHERE id = ?').bind(id).first();
      if (existing) throw new StoreError(409, 'This project already exists.');
      await db
        .prepare('INSERT INTO projects (id, owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .bind(id, ownerId, name, now, now)
        .run();
      return { id, name, paperIds: [], addedAt: {}, createdAt: now, updatedAt: now };
    },

    async renameProject(ownerId, projectId, input) {
      const name = cleanProjectName(input);
      await requireProject(ownerId, projectId);
      await db
        .prepare('UPDATE projects SET name = ?, updated_at = ? WHERE id = ?')
        .bind(name, Date.now(), projectId)
        .run();
      return { id: projectId, name };
    },

    /** Its papers stay in the library, with their notes. */
    async deleteProject(ownerId, projectId) {
      await requireProject(ownerId, projectId);
      await db.batch([
        db.prepare('DELETE FROM project_papers WHERE project_id = ?').bind(projectId),
        db.prepare('DELETE FROM exchanges WHERE owner_id = ? AND project_id = ?').bind(ownerId, projectId),
        // The notes are taken out of the repository next, so its row stays until then
        db.prepare("UPDATE git_folders SET error = '', tried_at = 0 WHERE project_id = ?").bind(projectId),
        db.prepare('UPDATE roadmaps SET project_id = NULL WHERE project_id = ?').bind(projectId),
        db.prepare('DELETE FROM projects WHERE id = ?').bind(projectId),
      ]);
      return { deleted: true };
    },

    async addProjectPaper(ownerId, projectId, paperId) {
      await requireProject(ownerId, projectId);
      await requirePaperOwner(ownerId, sanitizeId(paperId, 'paper ID'));
      const { n } = await db
        .prepare('SELECT COUNT(*) AS n FROM project_papers WHERE project_id = ?')
        .bind(projectId)
        .first();
      if (Number(n) >= MAX_PROJECT_PAPERS) {
        throw new StoreError(400, `A project can hold up to ${MAX_PROJECT_PAPERS} papers.`);
      }
      await db.batch([
        db
          .prepare(
            `INSERT INTO project_papers (project_id, paper_id, owner_id, added_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(project_id, paper_id) DO NOTHING`
          )
          .bind(projectId, paperId, ownerId, Date.now()),
        touchProject(projectId),
      ]);
      return { added: true };
    },

    async removeProjectPaper(ownerId, projectId, paperId) {
      await requireProject(ownerId, projectId);
      await db.batch([
        db.prepare('DELETE FROM project_papers WHERE project_id = ? AND paper_id = ?').bind(projectId, paperId),
        touchProject(projectId),
      ]);
      return { removed: true };
    },

    /** The project with its questions, and the notes and questions of each of its papers. */
    async getProjectNotebook(ownerId, projectId) {
      const project = await requireProject(ownerId, projectId);
      const inProject = 'paper_id IN (SELECT paper_id FROM project_papers WHERE project_id = ?)';
      const [members, notes, asked, exchanges, calls] = await Promise.all([
        db.prepare('SELECT paper_id FROM project_papers WHERE project_id = ? ORDER BY added_at DESC').bind(projectId).all(),
        db
          .prepare(`SELECT * FROM paper_notes WHERE owner_id = ? AND ${inProject} ORDER BY created_at`)
          .bind(ownerId, projectId)
          .all(),
        db
          .prepare(`SELECT * FROM exchanges WHERE owner_id = ? AND ${inProject} ORDER BY created_at`)
          .bind(ownerId, projectId)
          .all(),
        db
          .prepare('SELECT * FROM exchanges WHERE owner_id = ? AND project_id = ? ORDER BY created_at')
          .bind(ownerId, projectId)
          .all(),
        db
          .prepare(`SELECT * FROM calls WHERE owner_id = ? AND ${inProject} ORDER BY started_at`)
          .bind(ownerId, projectId)
          .all(),
      ]);
      return {
        id: project.id,
        name: project.name,
        createdAt: project.created_at,
        updatedAt: project.updated_at,
        paperIds: members.results.map((row) => row.paper_id),
        notes: notes.results.map(readNote),
        paperExchanges: asked.results.map(readExchange),
        exchanges: exchanges.results.map(readExchange),
        calls: calls.results.map(readCall),
      };
    },

    /* ----------------------------------------------------------- Folders in the notes repository */

    async listGitFolders(ownerId) {
      const { results } = await db.prepare('SELECT * FROM git_folders WHERE owner_id = ?').bind(ownerId).all();
      return results.map((row) => ({
        projectId: row.project_id,
        folder: row.folder,
        target: row.target,
        syncedChange: Number(row.synced_change) || 0,
        syncedAt: Number(row.synced_at) || 0,
        error: row.error,
      }));
    },

    /**
     * Projects whose folder is behind, and that nobody changed since `quietSince`. One that was tried after
     * `triedBefore` waits. `target` names where notes go now, so all are behind after it changed.
     * A few at a time, since one request can only ask so much of GitHub.
     */
    async listBehindProjects(target, quietSince, triedBefore) {
      const { results } = await db
        .prepare(
          `SELECT p.id, p.owner_id, p.name, p.updated_at, f.folder FROM projects p LEFT JOIN git_folders f ON f.project_id = p.id
           WHERE p.updated_at <= ? AND (f.project_id IS NULL OR
             ((p.updated_at > f.synced_change OR f.target != ?) AND (f.error = '' OR f.tried_at < ?)))
           ORDER BY p.updated_at LIMIT 2`
        )
        .bind(quietSince, target, triedBefore)
        .all();
      return results.map((row) => ({
        id: row.id,
        ownerId: row.owner_id,
        name: row.name,
        updatedAt: Number(row.updated_at),
        folder: row.folder,
      }));
    },

    /** Gives a project its folder: the first of these names that is free. */
    async claimGitFolder(ownerId, projectId, names) {
      for (const folder of names) {
        await db
          .prepare('INSERT INTO git_folders (project_id, owner_id, folder) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
          .bind(projectId, ownerId, folder)
          .run();
        const row = await db.prepare('SELECT folder FROM git_folders WHERE project_id = ?').bind(projectId).first();
        if (row) return row.folder;
      }
      throw new StoreError(409, 'No folder name is free for this project.');
    },

    /** False when another request began sending this project a moment ago. */
    async beginGitSend(projectId, now, busySince) {
      const row = await db
        .prepare('UPDATE git_folders SET tried_at = ? WHERE project_id = ? AND (tried_at < ? OR synced_at >= tried_at) RETURNING project_id')
        .bind(now, projectId, busySince)
        .first();
      return Boolean(row);
    },

    /** Deleted projects whose notes are still in the repository. */
    async listGoneProjects(triedBefore) {
      const { results } = await db
        .prepare(
          `SELECT f.* FROM git_folders f LEFT JOIN projects p ON p.id = f.project_id
           WHERE p.id IS NULL AND f.tried_at < ? LIMIT 2`
        )
        .bind(triedBefore)
        .all();
      return results.map((row) => ({ id: row.project_id, ownerId: row.owner_id, name: '', folder: row.folder, isGone: true }));
    },

    async forgetGitFolder(projectId) {
      await db.prepare('DELETE FROM git_folders WHERE project_id = ?').bind(projectId).run();
    },

    async endGitSend(projectId, { target, change, error }) {
      if (error) {
        await db.prepare('UPDATE git_folders SET error = ? WHERE project_id = ?').bind(error.slice(0, 300), projectId).run();
        return;
      }
      await db
        .prepare("UPDATE git_folders SET synced_change = ?, synced_at = ?, target = ?, error = '' WHERE project_id = ?")
        .bind(change, Date.now(), target, projectId)
        .run();
    },

    /* ----------------------------------------------------------- Uploaded files */

    async saveOriginal(ownerId, paperId, mimeType, bytes) {
      await requirePaperOwner(ownerId, sanitizeId(paperId, 'paper ID'));
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_ORIGINAL_BYTES) {
        throw new StoreError(413, 'This file is too large to keep.');
      }
      await blobs.put(originalKvKey(ownerId, paperId), bytes);
      await db.batch([
        db
          .prepare(
            `INSERT INTO paper_files (paper_id, owner_id, mime_type, size, created_at) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(paper_id) DO UPDATE SET mime_type = excluded.mime_type, size = excluded.size`
          )
          .bind(paperId, ownerId, mimeType, bytes.byteLength, Date.now()),
        touchProjectsOf(paperId),
      ]);
      return { saved: true };
    },

    async getOriginal(ownerId, paperId) {
      const row = await db
        .prepare(
          `SELECT f.mime_type, p.title, p.source_type, p.source_ref FROM paper_files f JOIN papers p ON p.id = f.paper_id
           WHERE f.paper_id = ? AND f.owner_id = ?`
        )
        .bind(sanitizeId(paperId, 'paper ID'), ownerId)
        .first();
      const bytes = row && (await blobs.get(originalKvKey(ownerId, paperId), 'arrayBuffer'));
      if (!bytes) return null;
      return { mimeType: row.mime_type, bytes, name: refOf(row) };
    },

    async listOriginals(ownerId) {
      const { results } = await db.prepare('SELECT paper_id FROM paper_files WHERE owner_id = ?').bind(ownerId).all();
      return new Set(results.map((row) => row.paper_id));
    },

    /* ----------------------------------------------------------- Notes and questions */

    async getPaperNotebook(ownerId, paperId) {
      // Asked first, so that places in a new text never pass for places in the old one
      const { edition } = await placeOf(ownerId, paperId);
      const [notes, exchanges, calls, labs] = await Promise.all([
        db
          .prepare('SELECT * FROM paper_notes WHERE owner_id = ? AND paper_id = ? ORDER BY created_at')
          .bind(ownerId, paperId)
          .all(),
        this.listPaperExchanges(ownerId, paperId),
        db
          .prepare('SELECT * FROM calls WHERE owner_id = ? AND paper_id = ? ORDER BY started_at')
          .bind(ownerId, paperId)
          .all(),
        this.listLabs(ownerId, paperId),
      ]);
      return { ...(isLaterEdition(edition) ? { edition } : {}), notes: notes.results.map(readNote), exchanges, calls: calls.results.map(readCall), labs };
    },

    /**
     * What a question about a paper needs. In one batch, so that the places of notes are places in this very text,
     * also when the paper is being read again. `paper` is missing when it isn't in the library.
     */
    async getPaperToAsk(ownerId, paperId) {
      const kept = (table, time) => db.prepare(`SELECT * FROM ${table} WHERE owner_id = ? AND paper_id = ? ORDER BY ${time}`).bind(ownerId, paperId);
      const [papers, notes, exchanges, calls] = await db.batch([
        db.prepare('SELECT * FROM papers WHERE owner_id = ? AND id = ?').bind(ownerId, paperId),
        kept('paper_notes', 'created_at'),
        kept('exchanges', 'created_at'),
        kept('calls', 'started_at'),
      ]);
      const [row] = papers.results;
      return {
        paper: row && (await hydratePaperRow(row, blobs)),
        notes: notes.results.map(readNote),
        exchanges: exchanges.results.map(readExchange),
        calls: calls.results.map(readCall),
      };
    },

    /** The AI readers that the owner described, and changes to those that come with the app, where empty text means no change. */
    async listAiReaders(ownerId) {
      const { results } = await db.prepare('SELECT * FROM ai_readers WHERE owner_id = ? ORDER BY created_at').bind(ownerId).all();
      return (results || []).map(({ id, name, about, persona, pen, removed_at }) => ({
        id, name, about, persona, pen, ...(removed_at ? { isRemoved: true } : {}),
      }));
    },

    /** Adds an AI reader or changes it. With `rename` the notes it wrote get that name as well. */
    async saveAiReader(ownerId, { id, name, about, persona, pen, isRemoved }, rename) {
      const now = Date.now();
      await db.batch([
        db
          .prepare(
            `INSERT INTO ai_readers (owner_id, id, name, about, persona, pen, removed_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(owner_id, id) DO UPDATE SET name = excluded.name, about = excluded.about, persona = excluded.persona,
               removed_at = excluded.removed_at, updated_at = excluded.updated_at`
          )
          .bind(ownerId, sanitizeId(id, 'reader ID'), name, about, persona, pen, isRemoved ? now : 0, now, now),
        ...(rename
          ? [
              db
                .prepare(`UPDATE paper_notes SET meta_json = json_set(meta_json, '$.labName', ?) WHERE owner_id = ? AND json_extract(meta_json, '$.lab') = ?`)
                .bind(rename, ownerId, id),
            ]
          : []),
      ]);
    },

    /** How far the AI labs are with a paper. */
    async listLabs(ownerId, paperId) {
      const { results } = await db
        .prepare('SELECT * FROM paper_labs WHERE owner_id = ? AND paper_id = ?')
        .bind(ownerId, paperId)
        .all();
      return results.map(readLab);
    },

    /** Gives a lab its turn on a paper of the owner's. Null while another request, as from a second device, has it. */
    async beginLabTurn(ownerId, paperId, lab, longest) {
      const now = Date.now();
      const row = await db
        .prepare(
          `INSERT INTO paper_labs (paper_id, lab, owner_id, busy_until) VALUES (?, ?, ?, ?)
           ON CONFLICT(paper_id, lab) DO UPDATE SET busy_until = excluded.busy_until
           WHERE owner_id = excluded.owner_id AND busy_until < ?
           RETURNING *`
        )
        .bind(paperId, lab, ownerId, now + longest, now)
        .first();
      return row ? readLab(row) : null;
    },

    /** Ends the turn of a reader, by its `id` and `name`, with what it wrote. Without a `state` it comes to nothing, and can be tried again. */
    async endLabTurn(ownerId, paperId, { id: lab, name: labName }, state = null, written = [], edition = 1) {
      const now = Date.now();
      const to = written.length ? await moverToNow(ownerId, paperId, edition) : null;
      const rows = written.map(({ quote, note, place, replyTo }, i) => ({
        id: crypto.randomUUID(),
        paper_id: paperId,
        quote: quote.slice(0, MAX_QUOTE),
        note: note.slice(0, MAX_NOTE),
        place_json: place ? JSON.stringify(to ? movedPlace(place, to) : place) : null,
        meta_json: cleanNoteOrigin({ by: 'ai', lab, labName, replyTo }),
        // One after another, so that they keep their order
        created_at: now + i,
        updated_at: now + i,
      }));
      await db.batch([
        ...rows.map((r) =>
          db
            .prepare(
              `INSERT INTO paper_notes (id, owner_id, paper_id, quote, note, place_json, meta_json, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(r.id, ownerId, r.paper_id, r.quote, r.note, r.place_json, r.meta_json, r.created_at, r.updated_at)
        ),
        db
          .prepare(
            `UPDATE paper_labs SET busy_until = 0, read_at = COALESCE(?, read_at), heard_at = COALESCE(?, heard_at)
             WHERE paper_id = ? AND lab = ? AND owner_id = ?`
          )
          .bind(state?.readAt ?? null, state?.heardAt ?? null, paperId, lab, ownerId),
        ...(rows.length ? [touchProjectsOf(paperId)] : []),
      ]);
      return rows.map(readNote);
    },

    /** The film of a paper and what is there of one being made, both null when there is none. */
    async getFilm(ownerId, paperId) {
      await requirePaperOwner(ownerId, sanitizeId(paperId, 'paper ID'));
      return readFilm(await db.prepare('SELECT * FROM paper_films WHERE paper_id = ? AND owner_id = ?').bind(paperId, ownerId).first());
    },

    /** Gives a request the next step of a film to do. Null while another one, as from a second device, is at it. */
    async beginFilmTurn(ownerId, paperId, longest) {
      const now = Date.now();
      const row = await db
        .prepare(
          `INSERT INTO paper_films (paper_id, owner_id, busy_until, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(paper_id) DO UPDATE SET busy_until = excluded.busy_until
           WHERE owner_id = excluded.owner_id AND busy_until < ?
           RETURNING *`
        )
        .bind(paperId, ownerId, now + longest, now, now)
        .first();
      return row ? { ...readFilm(row), turn: row.busy_until } : null;
    },

    /** Keeps what a step came to, and gives the turn that goes on from now. Null when it went to someone else or the film was deleted in the meantime. */
    async saveFilmWork(ownerId, paperId, turn, work, longest) {
      const text = JSON.stringify(work);
      if (new TextEncoder().encode(text).byteLength > MAX_FILM_BYTES) throw new StoreError(413, 'This video is too long to save.');
      const now = Date.now();
      const { meta } = await db
        .prepare('UPDATE paper_films SET work_json = ?, updated_at = ?, busy_until = ? WHERE paper_id = ? AND owner_id = ? AND busy_until = ?')
        .bind(text, now, now + longest, paperId, ownerId, turn)
        .run();
      return meta.changes > 0 ? now + longest : null;
    },

    /** Ends a turn, with the finished film if it is. The recordings of the film before it go then. */
    async endFilmTurn(ownerId, paperId, turn, film = null) {
      const change = film ? 'film_json = ?, work_json = NULL, ' : '';
      const { meta } = await db
        .prepare(`UPDATE paper_films SET ${change}busy_until = 0, updated_at = ? WHERE paper_id = ? AND owner_id = ? AND busy_until = ?`)
        .bind(...(film ? [JSON.stringify(film)] : []), Date.now(), paperId, ownerId, turn)
        .run();
      if (!film || !meta.changes) return;
      const { results } = await db
        .prepare("DELETE FROM paper_audio WHERE owner_id = ? AND paper_id = ? AND segment_id GLOB 'film-*' AND segment_id NOT GLOB ? RETURNING kv_key")
        .bind(ownerId, paperId, `film-${film.madeAt}-*`)
        .all();
      await removeFiles(results.map((row) => row.kv_key));
    },

    /* ---------------------------------------------------------- References */

    /** What is known of a paper's references by their keys, and which other papers of the library cite the same work */
    async getReferences(ownerId, paperId) {
      const of = [ownerId, sanitizeId(paperId, 'paper ID')];
      const [rows, shared] = await db.batch([
        db.prepare('SELECT * FROM paper_references WHERE owner_id = ? AND paper_id = ?').bind(...of),
        db
          .prepare(
            `SELECT DISTINCT here.ref_key, other.paper_id FROM paper_references AS here
             JOIN paper_references AS other ON other.owner_id = here.owner_id AND other.work_id = here.work_id AND other.paper_id != here.paper_id
             WHERE here.owner_id = ? AND here.paper_id = ?`
          )
          .bind(...of),
      ]);
      const alsoIn = Map.groupBy(shared.results, (row) => row.ref_key);
      return new Map(rows.results.map((row) => [row.ref_key, { ...readReference(row), alsoIn: (alsoIn.get(row.ref_key) ?? []).map((r) => r.paper_id) }]));
    },

    /** Keeps what was found out about references, each `{ key, … }`. What isn't given stays as it was. */
    async saveReferences(ownerId, paperId, references) {
      if (!references.length) return;
      await requirePaperOwner(ownerId, sanitizeId(paperId, 'paper ID'));
      const rows = references.map(({ key, workId, work, lookedAt, detailedAt, stars, why, ratedBy }) => ({
        key,
        work_id: workId,
        work_json: work && JSON.stringify(work),
        looked_at: lookedAt,
        detailed_at: detailedAt,
        stars,
        why,
        rated_by: ratedBy,
      }));
      const columns = ['work_id', 'work_json', 'looked_at', 'detailed_at', 'stars', 'why', 'rated_by'];
      await db
        .prepare(
          `INSERT INTO paper_references (owner_id, paper_id, ref_key, ${columns.join(', ')})
           SELECT ?, ?, json_extract(value, '$.key'), ${columns.map((c) => `json_extract(value, '$.${c}')`).join(', ')} FROM json_each(?) WHERE true
           ON CONFLICT(owner_id, paper_id, ref_key) DO UPDATE SET ${columns.map((c) => `${c} = COALESCE(excluded.${c}, ${c})`).join(', ')}`
        )
        .bind(ownerId, paperId, JSON.stringify(rows))
        .run();
    },

    /** How a paper's references hang together, `[citing, cited]` by their keys, and the order to read them in */
    async getReferenceMap(ownerId, paperId) {
      const row = await db
        .prepare('SELECT * FROM reference_maps WHERE owner_id = ? AND paper_id = ?')
        .bind(ownerId, sanitizeId(paperId, 'paper ID'))
        .first();
      return {
        links: safeJsonParse(row?.links_json, null),
        order: safeJsonParse(row?.order_json, null),
        ...(row?.ranked_by && { rankedBy: row.ranked_by }),
      };
    },

    /** What isn't given stays as it was */
    async saveReferenceMap(ownerId, paperId, { links, order, rankedBy }) {
      await requirePaperOwner(ownerId, sanitizeId(paperId, 'paper ID'));
      await db
        .prepare(
          `INSERT INTO reference_maps (paper_id, owner_id, links_json, order_json, ranked_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(paper_id) DO UPDATE SET links_json = COALESCE(excluded.links_json, links_json),
             order_json = COALESCE(excluded.order_json, order_json), ranked_by = COALESCE(excluded.ranked_by, ranked_by), updated_at = excluded.updated_at`
        )
        .bind(paperId, ownerId, links ? JSON.stringify(links) : null, order ? JSON.stringify(order) : null, rankedBy ?? null, Date.now())
        .run();
    },

    /** The references that the reader picked to read, of all papers. `rank` is there where the list was put in order. */
    async listPicks(ownerId) {
      const [picks, maps] = await db.batch([
        db
          .prepare(
            `SELECT p.*, r.work_json, r.stars FROM reference_picks AS p
             LEFT JOIN paper_references AS r ON r.owner_id = p.owner_id AND r.paper_id = p.paper_id AND r.ref_key = p.ref_key
             WHERE p.owner_id = ? ORDER BY p.paper_id, p.place`
          )
          .bind(ownerId),
        db
          .prepare(
            `SELECT paper_id, order_json FROM reference_maps
             WHERE owner_id = ? AND order_json IS NOT NULL AND paper_id IN (SELECT paper_id FROM reference_picks WHERE owner_id = ?)`
          )
          .bind(ownerId, ownerId),
      ]);
      const ranks = new Map(maps.results.map((row) => [row.paper_id, new Map(safeJsonParse(row.order_json, []).map(({ key }, i) => [key, i]))]));
      return picks.results.map((row) => {
        const rank = ranks.get(row.paper_id)?.get(row.ref_key);
        return { ...readPick(row), ...(rank !== undefined && { rank }) };
      });
    },

    /** `done` is true or false when the reader said so, and null to go by the shelf again. Without it that stays. */
    async savePicks(ownerId, paperId, picks, done) {
      await requirePaperOwner(ownerId, sanitizeId(paperId, 'paper ID'));
      await db
        .prepare(
          `INSERT INTO reference_picks (owner_id, paper_id, ref_key, place, entry, done, picked_at)
           SELECT ?, ?, json_extract(value, '$.key'), json_extract(value, '$.place'), json_extract(value, '$.entry'), ?, ? FROM json_each(?) WHERE true
           ON CONFLICT(owner_id, paper_id, ref_key) DO UPDATE SET place = excluded.place, entry = excluded.entry${done === undefined ? '' : ', done = excluded.done'}`
        )
        .bind(ownerId, paperId, done === undefined || done === null ? null : done ? 1 : 0, Date.now(), JSON.stringify(picks))
        .run();
    },

    async dropPicks(ownerId, paperId, keys) {
      await db
        .prepare('DELETE FROM reference_picks WHERE owner_id = ? AND paper_id = ? AND ref_key IN (SELECT value FROM json_each(?))')
        .bind(ownerId, sanitizeId(paperId, 'paper ID'), JSON.stringify(keys))
        .run();
    },

    /* ------------------------------------------------------------ Research */

    /** The questions to the literature, newest first, without what was found */
    async listResearch(ownerId) {
      const { results } = await db
        .prepare(
          `SELECT id, question, paper_id, project_id, created_at, result_json IS NOT NULL AS is_done,
                  json_extract(work_json, '$.place') AS place_json
           FROM research WHERE owner_id = ? ORDER BY created_at DESC LIMIT ${MOST_RESEARCH}`
        )
        .bind(ownerId)
        .all();
      return (results || []).map((row) => {
        const { work: _work, ...run } = readResearch(row);
        const { segmentIndex, label, quote } = safeJsonParse(row.place_json, null) ?? {};
        return { ...run, isDone: Boolean(row.is_done), ...(segmentIndex !== undefined && { place: { segmentIndex, label, quote } }) };
      });
    },

    async getResearch(ownerId, researchId) {
      const row = await db.prepare('SELECT * FROM research WHERE id = ? AND owner_id = ?').bind(sanitizeId(researchId, 'search ID'), ownerId).first();
      if (!row) throw new StoreError(404, 'This search was not found.');
      return readResearch(row);
    },

    /** Keeps a new question. One that was sent twice stays as it is. */
    async startResearch(ownerId, { id, question, paperId, projectId, work }) {
      const researchId = sanitizeId(id, 'search ID');
      await db
        .prepare(
          `INSERT INTO research (id, owner_id, question, paper_id, project_id, work_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO NOTHING`
        )
        .bind(researchId, ownerId, question, paperId ?? null, projectId ? sanitizeId(projectId, 'project ID') : null, JSON.stringify(work), Date.now())
        .run();
      return this.getResearch(ownerId, researchId);
    },

    /** Gives a request the next step to do. Null while another one, as from a second device, is at it. */
    async beginResearchTurn(ownerId, id, longest) {
      const now = Date.now();
      const row = await db
        .prepare('UPDATE research SET busy_until = ? WHERE id = ? AND owner_id = ? AND busy_until < ? RETURNING *')
        .bind(now + longest, id, ownerId, now)
        .first();
      return row ? { ...readResearch(row), turn: Number(row.busy_until) } : null;
    },

    /** Keeps what a step came to, unless the turn went to someone else in the meantime. Tells whether it did. */
    async saveResearch(ownerId, id, turn, work, result = null) {
      const { meta } = await db
        .prepare('UPDATE research SET work_json = ?, result_json = ? WHERE id = ? AND owner_id = ? AND busy_until = ?')
        .bind(work && JSON.stringify(work), result && JSON.stringify(result), id, ownerId, turn)
        .run();
      return meta.changes > 0;
    },

    async endResearchTurn(ownerId, id, turn) {
      await db.prepare('UPDATE research SET busy_until = 0 WHERE id = ? AND owner_id = ? AND busy_until = ?').bind(id, ownerId, turn).run();
    },

    /** The paragraphs of an open paper that a search found, or null when they are not kept */
    async getFoundText(ref) {
      const text = safeJsonParse(await blobs.get(foundTextKvKey(ref), 'text').catch(() => null), null);
      return Array.isArray(text) && text.length && text.every((p) => typeof p === 'string') ? text : null;
    },

    /** Keeps them for the next question once `reading` has them, also when that is too late for this one. Nobody waits for it. */
    keepFoundText(ref, reading) {
      const keep = (text) => text.length && blobs.put(foundTextKvKey(ref), JSON.stringify(text), { expirationTtl: KEEP_FOUND_SECONDS });
      const kept = reading.then(keep).catch(() => {});
      ctx?.waitUntil?.(kept);
    },

    /** Remembers which paper of the library a found one became */
    async linkFound(ownerId, researchId, key, paperId) {
      const id = sanitizeId(researchId, 'search ID');
      if (!/^S\d{1,3}$/.test(key)) throw new StoreError(400, 'Invalid paper.');
      const paper = sanitizeId(paperId, 'paper ID');
      await requirePaperOwner(ownerId, paper);
      await db.prepare(`UPDATE research SET added_json = json_set(added_json, '$.${key}', ?) WHERE id = ? AND owner_id = ?`).bind(paper, id, ownerId).run();
      return { saved: true };
    },

    /** Its question in the conversation about a paper or project goes too */
    async deleteResearch(ownerId, researchId) {
      await this.deleteExchange(ownerId, researchId);
      await db.prepare('DELETE FROM research WHERE id = ? AND owner_id = ?').bind(sanitizeId(researchId, 'search ID'), ownerId).run();
      return { deleted: true };
    },

    /* ------------------------------------------------------------ Roadmaps */

    async listRoadmaps(ownerId) {
      const [roadmaps, steps] = await Promise.all([
        db.prepare('SELECT * FROM roadmaps WHERE owner_id = ? ORDER BY created_at DESC').bind(ownerId).all(),
        db.prepare('SELECT * FROM roadmap_steps WHERE owner_id = ? ORDER BY roadmap_id, number').bind(ownerId).all(),
      ]);
      return roadmaps.results.map((row) => ({ ...readRoadmap(row), steps: steps.results.filter((s) => s.roadmap_id === row.id).map(readStep) }));
    },

    async getRoadmap(ownerId, roadmapId) {
      const { id, ...row } = await requireRoadmap(ownerId, roadmapId);
      const { results } = await db.prepare('SELECT * FROM roadmap_steps WHERE roadmap_id = ? ORDER BY number').bind(id).all();
      return { ...readRoadmap({ id, ...row }), steps: results.map(readStep) };
    },

    /** Saves a list of papers as `readList` reads it */
    async createRoadmap(ownerId, { id: given, name, projectId, about, parts, paths, papers }) {
      const id = sanitizeId(given, 'roadmap ID');
      if (await db.prepare('SELECT id FROM roadmaps WHERE id = ?').bind(id).first()) throw new StoreError(409, 'This roadmap already exists.');
      const { n } = await db.prepare('SELECT COUNT(*) AS n FROM roadmaps WHERE owner_id = ?').bind(ownerId).first();
      if (Number(n) >= MOST_ROADMAPS) throw new StoreError(400, `You can have up to ${MOST_ROADMAPS} roadmaps. Delete one that you no longer need.`);
      const project = projectId ? (await requireProject(ownerId, projectId)).id : null;
      const rows = papers.map(({ number, isDone, ...listed }) => ({ number, listed, done: isDone ? 1 : null }));
      await db.batch([
        db
          .prepare('INSERT INTO roadmaps (id, owner_id, name, about_json, project_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(id, ownerId, cleanRoadmapName(name), JSON.stringify({ about, parts, paths }), project, Date.now()),
        db
          .prepare(
            `INSERT INTO roadmap_steps (roadmap_id, number, owner_id, listed_json, done)
             SELECT ?, json_extract(value, '$.number'), ?, json_extract(value, '$.listed'), json_extract(value, '$.done') FROM json_each(?)`
          )
          .bind(id, ownerId, JSON.stringify(rows)),
      ]);
      return this.getRoadmap(ownerId, id);
    },

    /** Renames it, or changes the project that its papers go into */
    async changeRoadmap(ownerId, roadmapId, input) {
      const now = await requireRoadmap(ownerId, roadmapId);
      const name = input?.name === undefined ? now.name : cleanRoadmapName(input.name);
      const projectId = input?.projectId === undefined ? now.project_id : input.projectId && (await requireProject(ownerId, input.projectId)).id;
      await db.prepare('UPDATE roadmaps SET name = ?, project_id = ? WHERE id = ?').bind(name, projectId || null, now.id).run();
      return { name, ...(projectId ? { projectId } : {}) };
    },

    /** Its papers stay in the library */
    async deleteRoadmap(ownerId, roadmapId) {
      const { id } = await requireRoadmap(ownerId, roadmapId);
      await db.batch([db.prepare('DELETE FROM roadmap_steps WHERE roadmap_id = ?').bind(id), db.prepare('DELETE FROM roadmaps WHERE id = ?').bind(id)]);
      return { deleted: true };
    },

    /** What the reader says about a step: that they have read it or not, null for what its shelf says, or to skip it */
    async changeStep(ownerId, roadmapId, number, { done, isSkipped, paperId } = {}) {
      const { id } = await requireRoadmap(ownerId, roadmapId);
      const changes = [
        ...(done === undefined ? [] : [['done', done === null ? null : done ? 1 : 0]]),
        ...(isSkipped === undefined ? [] : [['skipped', isSkipped ? 1 : 0]]),
        ...(paperId === undefined ? [] : [['paper_id', sanitizeId(paperId, 'paper ID')]]),
      ];
      if (!changes.length) throw new StoreError(400, 'There is nothing to change.');
      if (paperId !== undefined) await requirePaperOwner(ownerId, paperId);
      const row = await db
        .prepare(`UPDATE roadmap_steps SET ${changes.map(([column]) => `${column} = ?`).join(', ')} WHERE roadmap_id = ? AND number = ? RETURNING *`)
        .bind(...changes.map(([, value]) => value), id, Number(number))
        .first();
      if (!row) throw new StoreError(404, 'This paper is not on the roadmap.');
      return readStep(row);
    },

    /** Keeps what the archives said about steps: a record, or null when they have none */
    async saveStepWorks(ownerId, roadmapId, found) {
      if (!found.length) return;
      const { id } = await requireRoadmap(ownerId, roadmapId);
      await db.batch(
        found.map(({ number, work }) =>
          db
            .prepare('UPDATE roadmap_steps SET work_json = ?, looked_at = ? WHERE roadmap_id = ? AND number = ?')
            .bind(work && JSON.stringify(work), Date.now(), id, number)
        )
      );
    },

    /** Saves a call as it stands. The app sends it again whenever something was said or found. */
    async saveCall(ownerId, paperId, callId, input) {
      const id = sanitizeId(callId, 'call ID');
      const { edition } = await requirePaperOwner(ownerId, sanitizeId(paperId, 'paper ID'));
      const { startedAt, endedAt, updatedAt, summary } = input ?? {};
      if (!Array.isArray(input?.turns) || !Array.isArray(input.findings) || !isTime(startedAt)) {
        throw new StoreError(400, 'This call could not be read.');
      }
      const to = await moverBetween(ownerId, paperId, editionOf(input), Number(edition));
      const { turns, findings } = to ? movedCall(input, paperId, to, true) : input;
      const places = to ? Number(edition) : editionOf(input);
      const body = JSON.stringify({
        summary: String(summary ?? ''),
        turns,
        findings,
        ...(isTime(endedAt) ? { endedAt } : {}),
        ...(isLaterEdition(places) ? { edition: places } : {}),
      });
      if (new TextEncoder().encode(body).byteLength > MAX_CALL_BYTES) {
        throw new StoreError(413, 'This call is too long to save.');
      }
      const now = Date.now();
      await db
        .prepare(
          `INSERT INTO calls (id, owner_id, paper_id, started_at, updated_at, body_json) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, body_json = excluded.body_json
           WHERE owner_id = excluded.owner_id AND paper_id = excluded.paper_id AND updated_at <= excluded.updated_at`
        )
        // A copy that waited on a device must not replace what was saved after it
        .bind(id, ownerId, paperId, startedAt, isTime(updatedAt) ? Math.min(updatedAt, now) : now, body)
        .run();
      const row = await db
        .prepare('SELECT * FROM calls WHERE id = ? AND owner_id = ? AND paper_id = ?')
        .bind(id, ownerId, paperId)
        .first();
      if (!row) throw new StoreError(404, 'This call was not found.');
      await touchProjectsOf(paperId).run();
      return readCall(row);
    },

    async deleteCall(ownerId, paperId, callId) {
      await db
        .prepare('DELETE FROM calls WHERE id = ? AND owner_id = ? AND paper_id = ?')
        .bind(callId, ownerId, paperId)
        .run();
      await touchProjectsOf(paperId).run();
      return { deleted: true };
    },

    async listPaperExchanges(ownerId, paperId) {
      const { results } = await db
        .prepare('SELECT * FROM exchanges WHERE owner_id = ? AND paper_id = ? ORDER BY created_at')
        .bind(ownerId, paperId)
        .all();
      return results.map(readExchange);
    },

    /** Adds a note, or changes what an earlier one says. What it is about stays the same. */
    async saveNote(ownerId, paperId, noteId, input) {
      const id = sanitizeId(noteId, 'note ID');
      const to = await moverToNow(ownerId, sanitizeId(paperId, 'paper ID'), editionOf(input));
      const note = String(input?.note ?? '').trim();
      if (note.length > MAX_NOTE) throw new StoreError(400, 'This note is too long to save.');
      const quote = String(input?.quote ?? '').trim().slice(0, MAX_QUOTE);
      if (!note && !quote) throw new StoreError(400, 'This note is empty.');
      const measured = cleanNotePlace(input?.place);
      // A note that was deleted and is put back may have lost its place earlier
      const lost = typeof input?.wasIn === 'string' ? { wasIn: input.wasIn.slice(0, 400) } : null;
      const place = measured && to ? movedPlace(measured, to) : (measured ?? lost);
      const now = Date.now();
      await db
        .prepare(
          `INSERT INTO paper_notes (id, owner_id, paper_id, quote, note, place_json, meta_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at,
             meta_json = COALESCE(paper_notes.meta_json, excluded.meta_json)
           WHERE owner_id = excluded.owner_id AND paper_id = excluded.paper_id`
        )
        .bind(id, ownerId, paperId, quote, note, place ? JSON.stringify(place) : null, cleanNoteOrigin(input), now, now)
        .run();
      const row = await db
        .prepare('SELECT * FROM paper_notes WHERE id = ? AND owner_id = ? AND paper_id = ?')
        .bind(id, ownerId, paperId)
        .first();
      if (!row) throw new StoreError(404, 'This note was not found.');
      await touchProjectsOf(paperId).run();
      return readNote(row);
    },

    /** Deletes a note and the answers to it. */
    async deleteNote(ownerId, paperId, noteId) {
      await db
        .prepare(
          `DELETE FROM paper_notes WHERE owner_id = ? AND paper_id = ? AND (id = ? OR json_extract(meta_json, '$.replyTo') = ?)`
        )
        .bind(ownerId, paperId, noteId, noteId)
        .run();
      await touchProjectsOf(paperId).run();
      return { deleted: true };
    },

    /** Keeps a question with its answer. The caller has checked that the paper or project is the owner's. */
    async saveExchange(ownerId, input) {
      const exchange = {
        id: input.id ?? crypto.randomUUID(),
        owner_id: ownerId,
        paper_id: input.paperId ?? null,
        project_id: input.projectId ?? null,
        model: input.model,
        question: input.question,
        answer: input.answer,
        segment_index: isIndex(input.segmentIndex, 10_000) ? input.segmentIndex : null,
        place_label: input.placeLabel ? String(input.placeLabel).slice(0, 200) : null,
        quote: String(input.quote ?? '').trim().slice(0, MAX_QUOTE),
        sources_json: input.sources ? JSON.stringify(input.sources) : null,
        created_at: input.createdAt ?? Date.now(),
      };
      const columns = Object.keys(exchange);
      await db.batch([
        db
          .prepare(`INSERT INTO exchanges (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
          .bind(...Object.values(exchange)),
        input.projectId ? touchProject(input.projectId) : touchProjectsOf(input.paperId),
      ]);
      return readExchange(exchange);
    },

    async deleteExchange(ownerId, exchangeId) {
      const row = await db
        .prepare('SELECT paper_id, project_id FROM exchanges WHERE id = ? AND owner_id = ?')
        .bind(exchangeId, ownerId)
        .first();
      if (!row) return { deleted: true };
      await db.batch([
        db.prepare('DELETE FROM exchanges WHERE id = ?').bind(exchangeId),
        // A search of the literature has the same id
        db.prepare('DELETE FROM research WHERE id = ? AND owner_id = ?').bind(exchangeId, ownerId),
        row.project_id ? touchProject(row.project_id) : touchProjectsOf(row.paper_id),
      ]);
      return { deleted: true };
    },

    /* ----------------------------------------------------------- Preview Tokens */

    async listTokensForOwner(ownerId) {
      const { results } = await db
        .prepare(
          'SELECT token, owner_id, scope, paper_id, active, created_at FROM preview_tokens WHERE owner_id = ? AND active != 0 ORDER BY created_at DESC'
        )
        .bind(ownerId)
        .all();
      return (results || []).map(readToken);
    },

    async getToken(token) {
      const row = await db
        .prepare('SELECT token, owner_id, scope, paper_id, active, created_at FROM preview_tokens WHERE token = ?')
        .bind(token)
        .first();
      return row?.active ? readToken(row) : null;
    },

    async saveToken(record) {
      await db
        .prepare(
          `INSERT INTO preview_tokens (token, owner_id, scope, paper_id, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(
          record.token,
          record.ownerId,
          record.scope,
          record.paperId || null,
          record.active === false ? 0 : 1,
          Number(record.createdAt) || Date.now()
        )
        .run();
    },

    async deleteToken(token) {
      await db.prepare('DELETE FROM preview_tokens WHERE token = ?').bind(token).run();
    },
  };
}
