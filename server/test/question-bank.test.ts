import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Relationship } from '../src/app.ts';
import {
  ageGroupFor, ageGroupOf, eligibleQuestions, followupsOf, syncQuestions, type Question,
} from '../src/conversation/question-bank.ts';
import { questions, TOPICS, type QuestionSeed } from '../src/conversation/questions.ts';
import { openDb } from '../src/db.ts';

function setup() {
  const db = openDb(':memory:');
  syncQuestions(db);
  return db;
}
const ids = (list: Question[]) => list.map((q) => q.id);
const base = { ageGroup: null, language: 'hi-Latn', kind: 'opener' } as const;

test('seed content is well formed', () => {
  const byId = new Map(questions.map((q) => [q.id, q]));
  assert.equal(byId.size, questions.length, 'duplicate id');
  const linked = new Set(questions.flatMap((q) => q.followups ?? []));
  const texts = new Set<string>();
  for (const q of questions) {
    if (q.intent === 'closing') {
      assert.ok(q.linkedOnly && !q.opener && !linked.has(q.id), `${q.id}: a goodbye must never be asked as a question`);
      assert.match(q.hi, /^[\u0900-\u097F\s\d,।.]+$/, q.id);
      const wrong = q.id.endsWith('.aap') ? /तुम|\btum/i : /आप|\baap/i;
      assert.doesNotMatch(q.hi + q.hinglish, wrong, q.id);
      continue;
    }
    assert.ok(q.relationship === null || Relationship.options.includes(q.relationship as any), q.id);
    assert.ok(TOPICS.includes(q.topic), q.id);
    assert.match(q.hi, /^[\u0900-\u097F\s,?.!-]+$/, `${q.id}: Hindi must be in Devanagari`);
    assert.match(q.hinglish, /^[A-Za-z\s,?.!-]+$/, `${q.id}: Hinglish must be in Latin letters`);
    if (q.relationship === null) {
      assert.doesNotMatch(q.hi, /आप|तुम/, `${q.id}: must suit any relationship`);
      assert.doesNotMatch(q.hinglish, /\b(aap|tum)/i, `${q.id}: must suit any relationship`);
    }
    if (['health', 'father', 'mother'].includes(q.topic)) assert.ok(!q.opener, `${q.id}: must not open a conversation`);
    // A specific follow-up must not leak to another relationship.
    for (const f of q.followups ?? []) {
      const target = byId.get(f);
      assert.ok(target, `${q.id} links to missing ${f}`);
      assert.ok(target.relationship === null || target.relationship === q.relationship, `${q.id} -> ${f}`);
      assert.ok(!target.age || target.age === q.age, `${q.id} -> ${f}`);
    }
    const key = `${q.relationship}|${q.hi}`;
    assert.ok(!texts.has(key), `${q.id}: duplicate wording`);
    texts.add(key);
    if (q.linkedOnly) assert.ok(!q.opener && linked.has(q.id), `${q.id}: linkedOnly needs a link`);
    assert.ok(q.opener || linked.has(q.id) || q.relationship === null, `${q.id} can never be asked`);
  }
});

test('every relationship has an opener in both languages, even with unknown age', () => {
  const db = setup();
  for (const relationshipType of Relationship.options) {
    for (const language of ['hi', 'hi-Latn'] as const) {
      assert.ok(eligibleQuestions(db, { ...base, relationshipType, language }).length >= 2, relationshipType);
    }
  }
});

test('returns questions for the relationship first, and never another relationship\'s', () => {
  const list = eligibleQuestions(setup(), { ...base, relationshipType: 'Mother' });
  assert.equal(list[0].id, 'mother.cooked_today');
  assert.equal(list[0].text, 'Aaj kya banaya aapne?');
  assert.ok(list.every((q) => q.relationshipType === 'Mother' || q.relationshipType === null));
  assert.equal(list.at(-1)!.relationshipType, null);
});

test('brothers and sisters also get sibling questions, but not each other\'s', () => {
  const db = setup();
  const brother = ids(eligibleQuestions(db, { ...base, relationshipType: 'Brother' }));
  assert.ok(brother.includes('brother.watched') && brother.includes('sibling.weekend'));
  assert.ok(!brother.some((id) => id.startsWith('sister.')));
  const sibling = ids(eligibleQuestions(db, { ...base, relationshipType: 'Sibling' }));
  assert.ok(!sibling.some((id) => /^(brother|sister)\./.test(id)));
});

test('age-specific questions need a matching known age', () => {
  const db = setup();
  const forAge = (ageGroup: 'senior' | 'adult' | null) =>
    ids(eligibleQuestions(db, { ...base, relationshipType: 'Father', ageGroup }));
  assert.ok(forAge('senior').includes('father.walk') && !forAge('senior').includes('father.work'));
  assert.ok(forAge('adult').includes('father.work') && !forAge('adult').includes('father.walk'));
  assert.ok(!forAge(null).includes('father.work') && !forAge(null).includes('father.walk'));
});

test('finds follow-ups by link and by topic', () => {
  const db = setup();
  assert.deepEqual(ids(followupsOf(db, 'mother.cooked_today', 'hi')), ['mother.father_enjoyed', 'mother.family_enjoyed']);
  const health = eligibleQuestions(db, { ...base, relationshipType: 'Father', kind: 'followup', topics: ['health'] });
  assert.ok(ids(health).includes('health.doctor_said'));
  assert.ok(health.every((q) => q.topic === 'health'));
  assert.deepEqual(eligibleQuestions(db, { ...base, relationshipType: 'Father', kind: 'followup', topics: [] }), []);
});

test('syncing again applies edits and retires removed questions without deleting them', () => {
  const db = setup();
  const edited: QuestionSeed[] = [{ ...questions.find((q) => q.id === 'any.day')!, hinglish: 'Din kaisa tha?', followups: [] }];
  syncQuestions(db, edited);
  const list = eligibleQuestions(db, { ...base, relationshipType: 'Mother' });
  assert.deepEqual(list.map((q) => q.text), ['Din kaisa tha?']);
  assert.equal((db.prepare('SELECT count(*) n FROM questions').get() as any).n, questions.length);
  assert.throws(() => syncQuestions(db, [{ ...edited[0], followups: ['missing'] }]), /FOREIGN KEY/);
  assert.equal(eligibleQuestions(db, { ...base, relationshipType: 'Mother' }).length, 1); // rolled back
});

test('age groups change on the birthday; no year means unknown', () => {
  const today = new Date(2026, 5, 15);
  const cases: [string | null, string | null][] = [
    [null, null], ['06-15', null], ['2013-06-16', 'child'], ['2013-06-15', 'teen'],
    ['2006-06-16', 'teen'], ['2006-06-15', 'adult'], ['1966-06-16', 'adult'], ['1966-06-15', 'senior'],
  ];
  for (const [birthday, group] of cases) assert.equal(ageGroupOf(birthday, today), group, String(birthday));
});

test('looks up the age group from the birthday the user saved', () => {
  const db = setup();
  db.exec(`
    INSERT INTO users VALUES ('asha', '+1', 'Asha', 1), ('ben', '+2', 'Ben', 1);
    INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES ('r', 'asha', 'ben', 'Father', 'Family', 1);
    INSERT INTO homes VALUES ('h', 'One', 'asha', 1);
    INSERT INTO members (id, home_id, phone, name, relationship, category, status, invited_by, birthday, created_at)
      VALUES ('m', 'h', '+2', 'Ben', 'Father', 'Family', 'accepted', 'asha', '1950-01-01', 1);
  `);
  assert.equal(ageGroupFor(db, 'r'), 'senior');
  db.exec(`UPDATE members SET birthday = '01-01'`);
  assert.equal(ageGroupFor(db, 'r'), null);
});
