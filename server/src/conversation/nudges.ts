import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Signal } from './answer-analyser.ts';
import type { Danger } from './emergency-words.ts';
import { higher, type Evaluation, type Level, type Reason } from './seriousness-evaluator.ts';

export type Nudge = {
  id: string;
  relationshipId: string;
  name: string;
  phone: string;
  seriousness: 'medium' | 'high';
  reason: string;
  /** What the user's personal agent should say after the reason. */
  suggestion: string;
  createdAt: number;
};

const SUGGESTIONS = {
  medium: 'It might be a good time to call.',
  high: 'Please call now. If you think someone is in danger, contact emergency services (112 in India).',
};

// Fixed wording: the user sees no transcript, and nothing here is written by the LLM.
const SIGNALS: Record<Signal['type'], string> = {
  emergency: 'a possible emergency',
  needs_help_now: 'needing help',
  severe_symptom: 'a serious symptom',
  feeling_unwell: 'feeling unwell',
  medical_visit: 'a medical visit',
  medical_appointment: 'an upcoming medical appointment',
  emotional_distress: 'having a hard time',
  important_event: 'an important personal event',
};
const WORDS: Record<Danger, string> = {
  chest_pain: 'chest pain',
  breathing: 'trouble breathing',
  unconscious: 'someone being unconscious',
  bleeding: 'bleeding',
  heart_or_stroke: 'a heart attack or stroke',
  accident: 'an accident',
  fall: 'a fall',
  poison: 'poison',
  self_harm: 'not wanting to live',
  calls_for_help: 'needing urgent help',
};
const RELATIVES = new Set([
  'mother', 'father', 'brother', 'sister', 'sibling', 'grandmother', 'grandfather', 'grandparent', 'spouse', 'husband', 'wife',
  'son', 'daughter', 'child', 'uncle', 'aunt', 'cousin',
]);

export function describe(reasons: Reason[], relationshipType: string): string {
  const speaker = relationshipType.toLowerCase();
  const who = ['other', 'relative'].includes(speaker) ? 'Your relative' : `Your ${speaker}`;
  const things = reasons.map((r) => {
    if (r.kind === 'help_unclear') return 'needing help, though it is not clear with what';
    if (r.kind === 'words') return WORDS[r.danger];
    if (r.person === speaker) return SIGNALS[r.type];
    return `${SIGNALS[r.type]} (about ${RELATIVES.has(r.person) ? `their ${r.person}` : 'someone else'})`;
  });
  const list = [...new Set(things)].slice(0, 3);
  return `${who} mentioned ${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]}.`;
}

/**
 * Saves the result for an answer: raises the conversation's level (it never drops
 * within a conversation) and creates or updates the call recommendation. There is
 * at most one open recommendation per family member, so the user isn't flooded.
 */
export function recordSeriousness(db: DatabaseSync, messageId: string, evaluation: Evaluation, now = Date.now()): Level {
  const m = db.prepare(
    `SELECT c.id AS conversationId, c.seriousness, c.relationship_id AS relationshipId, r.type
     FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN relationships r ON r.id = c.relationship_id
     WHERE m.id = ? AND m.role = 'family_member'`,
  ).get(messageId) as { conversationId: string; seriousness: Level; relationshipId: string; type: string } | undefined;
  if (!m) throw new Error('Seriousness can only be recorded for an answer.');
  const level = higher(m.seriousness, evaluation.level);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE conversations SET seriousness = ? WHERE id = ?').run(level, m.conversationId);
    if (evaluation.level !== 'low') {
      const reason = describe(evaluation.reasons, m.type);
      const done = db.prepare('SELECT 1 FROM nudges WHERE message_id = ?').get(messageId);
      const open = db.prepare(`SELECT id, seriousness FROM nudges WHERE relationship_id = ? AND status = 'pending'`)
        .get(m.relationshipId) as { id: string; seriousness: Level } | undefined;
      if (done) {
        // Already recorded for this answer.
      } else if (!open) {
        db.prepare(`INSERT INTO nudges (id, relationship_id, message_id, kind, seriousness, reason, created_at) VALUES (?, ?, ?, 'call', ?, ?, ?)`)
          .run(randomUUID(), m.relationshipId, messageId, evaluation.level, reason, now);
      } else if (higher(evaluation.level, open.seriousness) === evaluation.level) {
        db.prepare('UPDATE nudges SET message_id = ?, seriousness = ?, reason = ?, created_at = ? WHERE id = ?')
          .run(messageId, evaluation.level, reason, now, open.id);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return level;
}

/** Notes that someone stopped replying after being asked if they need help. Done once per conversation. */
export function recordSilence(db: DatabaseSync, conversationId: string, now = Date.now()) {
  const c = db.prepare(
    `SELECT c.relationship_id AS relationshipId, r.type,
       (SELECT id FROM messages WHERE conversation_id = c.id AND role = 'family_member' ORDER BY seq DESC LIMIT 1) AS answerId
     FROM conversations c JOIN relationships r ON r.id = c.relationship_id WHERE c.id = ? AND c.silence_noted_at IS NULL`,
  ).get(conversationId) as { relationshipId: string; type: string; answerId: string | null } | undefined;
  if (!c) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE conversations SET silence_noted_at = ? WHERE id = ?').run(now, conversationId);
    const { changes } = db.prepare(
      `UPDATE nudges SET reason = reason || ' They stopped replying when asked if they need help.', created_at = ?
       WHERE relationship_id = ? AND status = 'pending'`).run(now, c.relationshipId);
    if (!changes && c.answerId) {
      const speaker = c.type.toLowerCase();
      db.prepare(
        `INSERT INTO nudges (id, relationship_id, message_id, kind, seriousness, reason, created_at) VALUES (?, ?, ?, 'call', 'medium', ?, ?)
         ON CONFLICT (message_id, kind) DO NOTHING`, // the user already dealt with this answer
      ).run(randomUUID(), c.relationshipId, c.answerId,
        `Your ${['other', 'relative'].includes(speaker) ? 'relative' : speaker} stopped replying when asked if they need help.`, now);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Open call recommendations for a user, most serious first. */
export function pendingNudges(db: DatabaseSync, userId: string): Nudge[] {
  const rows = db.prepare(
    `SELECT n.id, n.relationship_id AS relationshipId, coalesce(f.name, r.type) AS name, f.phone, n.seriousness, n.reason, n.created_at AS createdAt
     FROM nudges n JOIN relationships r ON r.id = n.relationship_id JOIN users f ON f.id = r.family_member_id
     WHERE r.user_id = ? AND n.status = 'pending' ORDER BY n.seriousness = 'high' DESC, n.created_at DESC`,
  ).all(userId) as Omit<Nudge, 'suggestion'>[];
  return rows.map((n) => ({ ...n, suggestion: SUGGESTIONS[n.seriousness] }));
}

/** False if the nudge doesn't exist, isn't this user's, or is already closed. */
export function resolveNudge(db: DatabaseSync, userId: string, nudgeId: string, status: 'done' | 'dismissed', now = Date.now()): boolean {
  return db.prepare(
    `UPDATE nudges SET status = ?, resolved_at = ? WHERE id = ? AND status = 'pending'
     AND relationship_id IN (SELECT id FROM relationships WHERE user_id = ?)`,
  ).run(status, now, nudgeId, userId).changes === 1;
}
