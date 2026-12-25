import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/**
 * Records how a user sees a family member. If the pair already exists, only the
 * description changes, so conversations and sharing consent are kept.
 */
export function saveRelationship(
  db: DatabaseSync,
  r: { userId: string; familyMemberId: string; type: string; category: string },
) {
  db.prepare(
    `INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, family_member_id) DO UPDATE SET type = excluded.type, category = excluded.category`,
  ).run(randomUUID(), r.userId, r.familyMemberId, r.type, r.category, Date.now());
}
