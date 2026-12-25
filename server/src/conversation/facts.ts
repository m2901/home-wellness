import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Analysis, KnownFact } from './answer-analyser.ts';

export type Fact = KnownFact & {
  topic: string;
  status: 'current' | 'conflicting' | 'superseded';
  /** Null: this is the analyser's interpretation, not something a person confirmed. */
  confirmedAt: number | null;
  createdAt: number;
};

/** Facts still thought to hold, newest first. Conflicting ones are included. */
export function knownFacts(db: DatabaseSync, relationshipId: string, limit = 40): Fact[] {
  return db.prepare(
    `SELECT id, subject, fact, topic, status, confirmed_at AS confirmedAt, created_at AS createdAt
     FROM extracted_facts WHERE relationship_id = ? AND status <> 'superseded'
     ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  ).all(relationshipId, limit) as Fact[];
}

/**
 * Saves an analysis and its facts together. Older facts are never deleted or
 * reworded: an update marks the old one superseded, and a contradiction marks
 * both as conflicting. Safe to repeat for the same message.
 */
export function saveAnalysis(db: DatabaseSync, messageId: string, analysis: Analysis) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const { changes } = db.prepare(
      `UPDATE messages SET analysis_status = 'done', analysis = ? WHERE id = ? AND analysis_status IN ('pending', 'failed')`,
    ).run(JSON.stringify(analysis), messageId);
    if (changes) {
      const { relationshipId } = db.prepare(
        `SELECT c.relationship_id AS relationshipId FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = ?`,
      ).get(messageId) as { relationshipId: string };
      const insert = db.prepare(
        `INSERT INTO extracted_facts (id, relationship_id, message_id, subject, fact, topic, quote, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      // Matching relationship_id stops a bad reference touching anyone else's facts.
      const supersede = db.prepare(
        `UPDATE extracted_facts SET status = 'superseded', superseded_by = ? WHERE id = ? AND relationship_id = ? AND status <> 'superseded'`);
      const conflict = db.prepare(
        `UPDATE extracted_facts SET status = 'conflicting' WHERE id = ? AND relationship_id = ? AND status = 'current'`);

      for (const f of analysis.facts) {
        if (f.relation === 'repeats') continue;
        const id = randomUUID();
        insert.run(id, relationshipId, messageId, f.subject.trim().toLowerCase(), f.fact.trim(), f.topic, f.quote,
          f.relation === 'contradicts' ? 'conflicting' : 'current', Date.now());
        if (f.relation === 'updates') supersede.run(id, f.known_fact, relationshipId);
        if (f.relation === 'contradicts') conflict.run(f.known_fact, relationshipId);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Keeps the transcript and records that it still needs analysing. */
export function markAnalysisFailed(db: DatabaseSync, messageId: string) {
  db.prepare(`UPDATE messages SET analysis_status = 'failed' WHERE id = ? AND analysis_status = 'pending'`).run(messageId);
}
