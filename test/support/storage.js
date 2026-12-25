// Cloudflare's storage on this machine: SQLite for D1 and a Map for KV

import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = fs.readFileSync(new URL('../../cloudflare/schema.sql', import.meta.url), 'utf8');

/**
 * An empty database as the worker sees it, `DB`, and the SQLite behind it, for a look past the app.
 * `beforeTrip` is called before each request to it, with a list of the statements it brings, and can delay or fail it.
 */
export function createDatabase(beforeTrip = () => {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  const trip = async (statements, work) => {
    await beforeTrip(statements);
    return work();
  };
  const statement = (sql, values = []) => {
    const all = () => ({ results: sqlite.prepare(sql).all(...values) });
    // Rows too, since a batch can read
    const run = () => (/^SELECT|\bRETURNING\b/.test(sql) ? all() : { success: true, meta: { changes: sqlite.prepare(sql).run(...values).changes } });
    return {
      sql,
      runNow: run,
      bind: (...args) => statement(sql, args),
      first: () => trip([sql], () => sqlite.prepare(sql).get(...values) ?? null),
      all: () => trip([sql], all),
      run: () => trip([sql], run),
    };
  };
  // One trip, and all or nothing, as on Cloudflare
  const batch = (statements) =>
    trip(statements.map((s) => s.sql), () => {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((s) => s.runNow());
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    });
  return { sqlite, DB: { prepare: (sql) => statement(sql), batch } };
}

/** An empty store for files. `kept` has what is in it by key, and `reads` counts how often it was asked. */
export function createBlobs() {
  const kept = new Map();
  const read = (key, type) => {
    blobs.reads += 1;
    const value = kept.get(key)?.value;
    if (value === undefined) return null;
    if ((type?.type ?? type) === 'arrayBuffer') return new Uint8Array(typeof value === 'string' ? Buffer.from(value) : value).buffer;
    return typeof value === 'string' ? value : new TextDecoder().decode(value);
  };
  const blobs = {
    kept,
    reads: 0,
    async put(key, value, options) {
      kept.set(key, { value: typeof value === 'string' ? value : new Uint8Array(value.slice(0)), metadata: options?.metadata ?? null });
    },
    get: async (key, type) => read(key, type),
    getWithMetadata: async (key, type) => ({ value: read(key, type), metadata: kept.get(key)?.metadata ?? null }),
    delete: async (key) => void kept.delete(key),
  };
  return blobs;
}
