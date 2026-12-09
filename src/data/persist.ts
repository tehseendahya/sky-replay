/**
 * On-device storage (SQLite). History is kept as one blob per hour per the
 * HistoryStore layout, so a week is ~170 rows and saving after a sync only
 * rewrites the hours that changed.
 */
import * as SQLite from 'expo-sqlite';
import { HistoryStore, type StoredOutage } from '~engine/store/history-store';

let dbp: Promise<SQLite.SQLiteDatabase> | null = null;

function db() {
  dbp ??= (async () => {
    const d = await SQLite.openDatabaseAsync('sky-replay.db');
    await d.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS chunks (hour INTEGER PRIMARY KEY, blob BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS outages (key TEXT PRIMARY KEY, cause INTEGER, start_ms REAL, dur_s REAL);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    `);
    return d;
  })();
  return dbp;
}

// Writes run one at a time: expo-sqlite's transactions don't stop another
// write from landing in the middle and committing or rolling it back early.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

export async function getMeta<T>(k: string): Promise<T | null> {
  const row = await (await db()).getFirstAsync<{ v: string }>('SELECT v FROM meta WHERE k = ?', k);
  return row ? (JSON.parse(row.v) as T) : null;
}

async function writeMeta(d: SQLite.SQLiteDatabase, k: string, v: unknown) {
  await d.runAsync('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', k, JSON.stringify(v));
}

export async function setMeta(k: string, v: unknown) {
  const d = await db();
  await serial(() => writeMeta(d, k, v));
}

export async function loadStore(): Promise<HistoryStore> {
  const d = await db();
  const store = new HistoryStore();
  for (const r of await d.getAllAsync<{ hour: number; blob: Uint8Array }>('SELECT hour, blob FROM chunks')) {
    store.chunks.set(r.hour, HistoryStore.decodeChunk(r.hour, r.blob));
  }
  for (const o of await d.getAllAsync<{ key: string; cause: number; start_ms: number; dur_s: number }>('SELECT * FROM outages')) {
    store.outages.set(o.key, { key: o.key, cause: o.cause, startMs: o.start_ms, durS: o.dur_s });
  }
  const extra = await getMeta<{ sync: HistoryStore['sync']; gaps: HistoryStore['gaps']; probeFailures: HistoryStore['probeFailures'] }>('store');
  if (extra) {
    store.sync = extra.sync;
    store.gaps = extra.gaps;
    store.probeFailures = extra.probeFailures;
  }
  return store;
}

export async function saveStore(store: HistoryStore, savedOutages: Set<string>) {
  const d = await db();
  await serial(() => writeStore(d, store, savedOutages));
}

/** History older than this is deleted: Patterns and Report look back a week. */
const KEEP_HOURS = 8 * 24;

async function writeStore(d: SQLite.SQLiteDatabase, store: HistoryStore, savedOutages: Set<string>) {
  const hours = [...store.dirtyHours];
  store.dirtyHours.clear();
  const cutoffHour = store.chunks.size ? Math.max(...store.chunks.keys()) - KEEP_HOURS : 0;
  for (const h of store.chunks.keys()) if (h < cutoffHour) store.chunks.delete(h);
  for (const [k, o] of store.outages) if (o.startMs < cutoffHour * 3600e3) store.outages.delete(k);
  await d.withTransactionAsync(async () => {
    await d.runAsync('DELETE FROM chunks WHERE hour < ?', cutoffHour);
    await d.runAsync('DELETE FROM outages WHERE start_ms < ?', cutoffHour * 3600e3);
    for (const h of hours) {
      const ch = store.chunks.get(h);
      if (ch) await d.runAsync('INSERT OR REPLACE INTO chunks (hour, blob) VALUES (?, ?)', h, HistoryStore.encodeChunk(ch));
    }
    for (const o of store.outages.values() as Iterable<StoredOutage>) {
      if (savedOutages.has(o.key)) continue;
      await d.runAsync('INSERT OR REPLACE INTO outages (key, cause, start_ms, dur_s) VALUES (?, ?, ?, ?)', o.key, o.cause, o.startMs, o.durS);
      savedOutages.add(o.key);
    }
  });
  await writeMeta(d, 'store', { sync: store.sync, gaps: store.gaps, probeFailures: store.probeFailures.slice(-500) });
}

export async function clearAll() {
  const d = await db();
  await serial(() => d.execAsync('DELETE FROM chunks; DELETE FROM outages; DELETE FROM meta;'));
}
