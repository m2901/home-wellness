import { DatabaseSync } from 'node:sqlite';
import { migrate } from './migrations.ts';

export function openDb(path: string) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}
