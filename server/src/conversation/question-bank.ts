import type { DatabaseSync } from 'node:sqlite';
import { questions as bundled, type AgeGroup, type QuestionSeed, type Topic } from './questions.ts';

export const LANGUAGES = ['hi', 'hi-Latn'] as const; // Hindi (Devanagari), Hinglish
export type Language = (typeof LANGUAGES)[number];

export type Question = {
  id: string;
  relationshipType: string | null;
  ageGroup: AgeGroup | null;
  topic: Topic;
  intent: string;
  priority: number;
  /** 1 if it only makes sense after a question that links to it. */
  linkedOnly: number;
  text: string;
};

const COLUMNS = `q.id, q.relationship_type AS relationshipType, q.age_group AS ageGroup,
  q.topic, q.intent, q.priority, q.linked_only AS linkedOnly, t.text`;

// Specific to the relationship first, then by priority. The id keeps ties stable.
const ORDER = 'ORDER BY q.relationship_type IS NULL, q.priority DESC, q.id';

/**
 * Makes the database match the seed. Questions removed from the seed are switched
 * off rather than deleted, because past messages refer to them.
 */
export function syncQuestions(db: DatabaseSync, seed: QuestionSeed[] = bundled) {
  const saveQuestion = db.prepare(
    `INSERT INTO questions (id, relationship_type, age_group, topic, intent, priority, is_opener, linked_only, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT (id) DO UPDATE SET relationship_type = excluded.relationship_type, age_group = excluded.age_group,
       topic = excluded.topic, intent = excluded.intent, priority = excluded.priority,
       is_opener = excluded.is_opener, linked_only = excluded.linked_only, active = 1`);
  const saveText = db.prepare(
    `INSERT INTO question_texts (question_id, language, text) VALUES (?, ?, ?)
     ON CONFLICT (question_id, language) DO UPDATE SET text = excluded.text`);
  const saveFollowup = db.prepare('INSERT INTO question_followups (question_id, followup_id) VALUES (?, ?)');

  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('UPDATE questions SET active = 0; DELETE FROM question_followups;');
    for (const q of seed) {
      saveQuestion.run(q.id, q.relationship, q.age ?? null, q.topic, q.intent, q.priority, q.opener ? 1 : 0, q.linkedOnly ? 1 : 0);
      saveText.run(q.id, 'hi', q.hi);
      saveText.run(q.id, 'hi-Latn', q.hinglish);
    }
    for (const q of seed) for (const f of q.followups ?? []) saveFollowup.run(q.id, f);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Questions that suit this person: openers to start a conversation, or
 * follow-ups, optionally on certain topics. An unknown age (null) only gets
 * questions that suit any age.
 */
export function eligibleQuestions(db: DatabaseSync, opts: {
  relationshipType: string;
  ageGroup: AgeGroup | null;
  language: Language;
  kind: 'opener' | 'followup';
  topics?: readonly Topic[];
}): Question[] {
  const { relationshipType: type } = opts;
  const types = type === 'Brother' || type === 'Sister' ? [type, 'Sibling'] : [type];
  return db.prepare(
    `SELECT ${COLUMNS} FROM questions q JOIN question_texts t ON t.question_id = q.id AND t.language = ?
     WHERE q.active = 1 AND q.is_opener = ?
       AND (q.relationship_type IS NULL OR q.relationship_type IN (SELECT value FROM json_each(?)))
       AND (q.age_group IS NULL OR q.age_group = ?)
       AND (? IS NULL OR q.topic IN (SELECT value FROM json_each(?)))
     ${ORDER}`,
  ).all(
    opts.language, opts.kind === 'opener' ? 1 : 0, JSON.stringify(types), opts.ageGroup,
    ...Array<string | null>(2).fill(opts.topics ? JSON.stringify(opts.topics) : null),
  ) as Question[];
}

/** The follow-ups predefined for one question. */
export function followupsOf(db: DatabaseSync, questionId: string, language: Language): Question[] {
  return db.prepare(
    `SELECT ${COLUMNS} FROM question_followups f
     JOIN questions q ON q.id = f.followup_id
     JOIN question_texts t ON t.question_id = q.id AND t.language = ?
     WHERE f.question_id = ? AND q.active = 1 ${ORDER}`,
  ).all(language, questionId) as Question[];
}

/** The wording to read aloud. Speech is clearest from Devanagari, even when the chat is in Hinglish. */
export function spokenText(db: DatabaseSync, q: { id: string | null; text: string }): string {
  const row = db.prepare(`SELECT text FROM question_texts WHERE question_id = ? AND language = 'hi'`).get(q.id) as
    { text: string } | undefined;
  return row?.text ?? q.text;
}

/** Null when the birthday is missing or has no year. */
export function ageGroupOf(birthday: string | null, today = new Date()): AgeGroup | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday ?? '');
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const beforeBirthday = today.getMonth() + 1 < month || (today.getMonth() + 1 === month && today.getDate() < day);
  const age = today.getFullYear() - year - (beforeBirthday ? 1 : 0);
  return age < 13 ? 'child' : age < 20 ? 'teen' : age < 60 ? 'adult' : 'senior';
}

/** Uses the birthday saved where this user added the family member to a Home. */
export function ageGroupFor(db: DatabaseSync, relationshipId: string, today = new Date()): AgeGroup | null {
  const row = db.prepare(
    `SELECT m.birthday FROM relationships r
     JOIN users u ON u.id = r.family_member_id
     JOIN members m ON m.phone = u.phone AND m.invited_by = r.user_id
     WHERE r.id = ? AND length(m.birthday) = 10 ORDER BY m.created_at DESC LIMIT 1`,
  ).get(relationshipId) as { birthday: string } | undefined;
  return ageGroupOf(row?.birthday ?? null, today);
}
