/**
 * On-device SQLite database (expo-sqlite).
 *
 * Currently a single `outbox` table backs the offline upload queue
 * (src/lib/outbox.ts). The database opens lazily on first use so importing
 * this module is side-effect free — and cheap under jest, where
 * expo-sqlite is mocked.
 */
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

const DB_NAME = 'physiomirror.db';

let dbPromise: Promise<SQLiteDatabase> | null = null;

export function getDb(): Promise<SQLiteDatabase> {
  dbPromise ??= openDatabaseAsync(DB_NAME).then(async (db) => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );
    `);
    return db;
  });
  return dbPromise;
}

/** Test hook — drop the cached connection (jest only). */
export function __resetDbForTests(): void {
  dbPromise = null;
}
