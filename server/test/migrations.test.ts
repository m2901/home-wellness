import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { migrate, migrations } from '../src/migrations.ts';

const version = (db: DatabaseSync) => (db.prepare('PRAGMA user_version').get() as any).user_version;

function seedUsers(db: DatabaseSync) {
  db.exec(`INSERT INTO users VALUES ('asha', '+1', 'Asha', 1), ('ben', '+2', 'Ben', 1), ('cal', '+3', 'Cal', 1)`);
}

/** A relationship with one conversation, one question and one answer. */
function seedConversation(db: DatabaseSync) {
  seedUsers(db);
  db.exec(`
    INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES ('r', 'asha', 'ben', 'Father', 'Family', 1);
    INSERT INTO conversations (id, relationship_id, language, started_at, last_interaction_at) VALUES ('c', 'r', 'hi', 1, 1);
    INSERT INTO messages (id, conversation_id, seq, role, text, created_at) VALUES ('q', 'c', 1, 'agent', 'चाय पी ली?', 1);
    INSERT INTO messages (id, conversation_id, seq, role, text, client_id, analysis_status, created_at)
      VALUES ('a', 'c', 2, 'family_member', 'haan, pee li', 'x', 'pending', 2);
  `);
}

test('upgrades a database made before migrations, keeping data and filling in relationships', () => {
  const dir = mkdtempSync(join(tmpdir(), 'home-'));
  try {
    const path = join(dir, 'old.db');
    const old = new DatabaseSync(path);
    old.exec(migrations[0]); // the original schema, with user_version still 0
    seedUsers(old);
    old.exec(`
      INSERT INTO homes VALUES ('h1', 'One', 'asha', 1), ('h2', 'Two', 'asha', 1);
      INSERT INTO members (id, home_id, phone, name, relationship, category, status, invited_by, created_at) VALUES
        ('m0', 'h1', '+1', 'Asha', NULL, NULL, 'accepted', NULL, 1),
        ('m1', 'h1', '+2', 'Ben', 'Relative', 'Family', 'accepted', 'asha', 2),
        ('m2', 'h2', '+2', 'Ben', 'Father', 'Family', 'accepted', 'asha', 3),
        ('m3', 'h1', '+3', 'Cal', 'Friend', 'Friends', 'pending', 'asha', 4);
    `);
    old.close();

    const db = openDb(path);
    assert.equal(version(db), migrations.length);
    assert.equal((db.prepare('SELECT count(*) n FROM members').get() as any).n, 4);
    const rows = () => db.prepare('SELECT user_id, family_member_id, type, sharing_accepted_at FROM relationships').all()
      .map((r) => ({ ...r }));
    const expected = [{ user_id: 'asha', family_member_id: 'ben', type: 'Father', sharing_accepted_at: null }];
    assert.deepEqual(rows(), expected);
    migrate(db); // running again changes nothing
    assert.deepEqual(rows(), expected);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    db.close();
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('a failed migration leaves the database as it was', () => {
  const db = new DatabaseSync(':memory:');
  assert.throws(() => migrate(db, ['CREATE TABLE a (x)', 'CREATE TABLE b (x); nonsense']));
  assert.equal(version(db), 1);
  assert.deepEqual(db.prepare('SELECT name FROM sqlite_master').all().map((r) => r.name), ['a']);
});

test('refuses a database from a newer server', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA user_version = 99');
  assert.throws(() => migrate(db), /newer than this server/);
});

test('constraints protect conversation state', () => {
  const db = openDb(':memory:');
  seedConversation(db);
  const rejects = (sql: string, why: RegExp) => assert.throws(() => db.exec(sql), why);
  rejects(`INSERT INTO conversations (id, relationship_id, language, started_at, last_interaction_at) VALUES ('c2', 'r', 'hi', 1, 1)`, /UNIQUE/);
  rejects(`INSERT INTO messages (id, conversation_id, seq, role, text, client_id, analysis_status, created_at)
           VALUES ('a2', 'c', 3, 'family_member', 'haan', 'x', 'pending', 3)`, /UNIQUE/);
  rejects(`INSERT INTO nudges (id, relationship_id, message_id, kind, seriousness, reason, created_at) VALUES ('n', 'r', 'a', 'call', 'low', '', 1)`, /CHECK/);
  rejects(`INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES ('s', 'cal', 'cal', 'Friend', 'Friends', 1)`, /CHECK/);
  db.exec(`UPDATE conversations SET status = 'ended'`);
  db.exec(`INSERT INTO conversations (id, relationship_id, language, started_at, last_interaction_at) VALUES ('c2', 'r', 'hi', 1, 1)`);
});

test('deleting a relationship deletes its conversations, facts and nudges', () => {
  const db = openDb(':memory:');
  seedConversation(db);
  db.exec(`
    INSERT INTO extracted_facts (id, relationship_id, message_id, subject, fact, topic, quote, created_at) VALUES ('f1', 'r', 'a', 'father', 'Had tea', 'food', 'pee li', 1);
    INSERT INTO extracted_facts (id, relationship_id, message_id, subject, fact, topic, quote, created_at) VALUES ('f2', 'r', 'a', 'father', 'Had chai', 'food', 'pee li', 2);
    UPDATE extracted_facts SET status = 'superseded', superseded_by = 'f2' WHERE id = 'f1';
    INSERT INTO nudges (id, relationship_id, message_id, kind, seriousness, reason, created_at) VALUES ('n', 'r', 'a', 'call', 'medium', 'x', 1);
    DELETE FROM relationships WHERE id = 'r';
  `);
  for (const t of ['conversations', 'messages', 'extracted_facts', 'nudges']) {
    assert.equal((db.prepare(`SELECT count(*) n FROM ${t}`).get() as any).n, 0, t);
  }
});

test('accepting an invitation creates the relationship; rejecting does not', async () => {
  const db = openDb(':memory:');
  const app = createApp({ db, sendSms: async () => {}, exposeCodes: true });
  const call = async (method: string, path: string, token = '', json?: unknown) =>
    (await app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: json === undefined ? undefined : JSON.stringify(json),
    })).json() as Promise<any>;
  const login = async (phone: string) => {
    const { devCode } = await call('POST', '/auth/code', '', { phone });
    return (await call('POST', '/auth/verify', '', { phone, code: devCode })) as { token: string; user: { id: string } };
  };
  const asha = await login('+14155550101');
  const ben = await login('+14155550102');
  const relationships = () => db.prepare('SELECT * FROM relationships').all() as any[];
  const inviteAndReply = async (relationship: string, accept: boolean) => {
    const { home } = await call('POST', '/homes', asha.token, { name: 'Home' });
    const { member } = await call('POST', `/homes/${home.id}/members`, asha.token,
      { name: 'Ben', phone: '+14155550102', relationship, category: 'Family' });
    await call('POST', `/invitations/${member.id}/respond`, ben.token, { accept });
  };

  await inviteAndReply('Relative', false);
  assert.equal(relationships().length, 0);
  await inviteAndReply('Relative', true);
  db.exec('UPDATE relationships SET sharing_accepted_at = 5');
  await inviteAndReply('Father', true); // a second Home updates the same relationship
  const [r, ...rest] = relationships();
  assert.equal(rest.length, 0);
  assert.deepEqual([r.user_id, r.family_member_id, r.type, r.sharing_accepted_at], [asha.user.id, ben.user.id, 'Father', 5]);
});
