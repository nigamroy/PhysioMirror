/**
 * In-memory stand-in for expo-sqlite's SQLiteDatabase, wired into jest via
 * the `expo-sqlite` mock in jest.setup.js. It implements exactly the
 * statements `SqliteOutboxStore` (src/lib/outbox.ts) issues against the
 * `outbox` table — enough to run adapter tests without a native module.
 */

export interface FakeRow {
  id: number;
  kind: string;
  payload: string;
  created_at: number;
  attempts: number;
  last_error: string | null;
}

export interface FakeDb {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: unknown[]): Promise<{ lastInsertRowId: number }>;
  getAllAsync<T>(sql: string): Promise<T[]>;
  /** Test handle: the backing rows. */
  __rows: FakeRow[];
}

export function createFakeDb(): FakeDb {
  const rows: FakeRow[] = [];
  let nextId = 1;

  return {
    __rows: rows,

    execAsync: () => Promise.resolve(),

    runAsync: (sql, params = []) => {
      if (sql.startsWith('INSERT INTO outbox')) {
        const id = nextId++;
        rows.push({
          id,
          kind: String(params[0]),
          payload: String(params[1]),
          created_at: Number(params[2]),
          attempts: 0,
          last_error: null,
        });
        return Promise.resolve({ lastInsertRowId: id });
      }
      if (sql.startsWith('UPDATE outbox SET payload')) {
        const row = rows.find((r) => r.id === Number(params[1]));
        if (row) row.payload = String(params[0]);
        return Promise.resolve({ lastInsertRowId: 0 });
      }
      if (sql.startsWith('DELETE FROM outbox')) {
        const id = Number(params[0]);
        const index = rows.findIndex((r) => r.id === id);
        if (index >= 0) rows.splice(index, 1);
        return Promise.resolve({ lastInsertRowId: 0 });
      }
      if (sql.includes('attempts = attempts + 1')) {
        const row = rows.find((r) => r.id === Number(params[1]));
        if (row) {
          row.attempts += 1;
          row.last_error = String(params[0]);
        }
        return Promise.resolve({ lastInsertRowId: 0 });
      }
      if (sql.includes('attempts = 0')) {
        for (const row of rows) {
          row.attempts = 0;
          row.last_error = null;
        }
        return Promise.resolve({ lastInsertRowId: 0 });
      }
      return Promise.reject(new Error(`fakeDb: unsupported SQL: ${sql}`));
    },

    getAllAsync: <T>(sql: string): Promise<T[]> => {
      if (sql.includes('COUNT(*)')) {
        return Promise.resolve([{ n: rows.length }] as T[]);
      }
      if (sql.startsWith('SELECT')) {
        return Promise.resolve([...rows].sort((a, b) => a.id - b.id) as T[]);
      }
      return Promise.reject(new Error(`fakeDb: unsupported SQL: ${sql}`));
    },
  };
}

/** Singleton returned by the mocked `openDatabaseAsync`. */
let shared: FakeDb | null = null;

export function getFakeDb(): FakeDb {
  shared ??= createFakeDb();
  return shared;
}

export function resetFakeDb(): void {
  shared = null;
}
