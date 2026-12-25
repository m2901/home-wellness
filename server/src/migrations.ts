import type { DatabaseSync } from 'node:sqlite';

/**
 * Applied in order, each in its own transaction. PRAGMA user_version records how
 * many have run. Never edit or reorder one that has shipped: add a new one.
 */
export const migrations: string[] = [
  // 1: Onboarding. IF NOT EXISTS because databases made before migrations
  // existed already have these tables, with user_version 0.
  `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL UNIQUE,          -- E.164, e.g. +14155550123
      name TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS login_codes (
      phone TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL,
      sent_at INTEGER NOT NULL,
      window_start INTEGER NOT NULL,       -- start of the hourly send limit
      window_count INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS homes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      owner_id TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL
    );

    -- One row per person per Home. It doubles as the invitation: invitees are
    -- matched by phone, so people without an account can be invited.
    -- relationship/category are from the point of view of invited_by.
    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      home_id TEXT NOT NULL REFERENCES homes(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      name TEXT NOT NULL,
      relationship TEXT,
      category TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected')),
      invited_by TEXT REFERENCES users(id),  -- NULL for the Home's creator
      birthday TEXT,                         -- YYYY-MM-DD, or MM-DD if year unknown
      anniversary TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE (home_id, phone)
    );
    CREATE INDEX IF NOT EXISTS members_by_phone ON members(phone, status);
  `,

  // 2: Conversation engine.
  `
    -- How user_id sees family_member_id ("she is my Mother"). One direction only:
    -- the reverse is a separate row. Exists once the invitation is accepted.
    CREATE TABLE relationships (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      family_member_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      sharing_accepted_at INTEGER,         -- when the family member agreed to what is shared; NULL = no conversations yet
      created_at INTEGER NOT NULL,
      UNIQUE (user_id, family_member_id),
      CHECK (user_id <> family_member_id)
    );
    CREATE INDEX relationships_by_family_member ON relationships(family_member_id);

    CREATE TABLE questions (
      id TEXT PRIMARY KEY,                 -- readable, e.g. mother.cooked_today
      relationship_type TEXT,              -- NULL = suits any relationship
      age_group TEXT,                      -- NULL = suits any age
      topic TEXT NOT NULL,
      intent TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 0, -- higher is asked first
      is_opener INTEGER NOT NULL DEFAULT 0 CHECK (is_opener IN (0, 1)),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
    );
    CREATE INDEX questions_by_relationship ON questions(relationship_type, active);

    -- Wording per language, so "already asked" and follow-ups work across languages.
    CREATE TABLE question_texts (
      question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      language TEXT NOT NULL,              -- hi = Hindi (Devanagari), hi-Latn = Hinglish
      text TEXT NOT NULL,
      PRIMARY KEY (question_id, language)
    );

    CREATE TABLE question_followups (
      question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      followup_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      PRIMARY KEY (question_id, followup_id),
      CHECK (question_id <> followup_id)
    );
    CREATE INDEX question_followups_by_followup ON question_followups(followup_id);

    CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      relationship_id TEXT NOT NULL REFERENCES relationships(id) ON DELETE CASCADE,
      language TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
      seriousness TEXT NOT NULL DEFAULT 'low' CHECK (seriousness IN ('low', 'medium', 'high')),
      pending_followups TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(pending_followups)),
      started_at INTEGER NOT NULL,
      last_interaction_at INTEGER NOT NULL
    );
    CREATE INDEX conversations_by_relationship ON conversations(relationship_id, started_at);
    -- Resuming is unambiguous: at most one open conversation per relationship.
    CREATE UNIQUE INDEX one_active_conversation ON conversations(relationship_id) WHERE status = 'active';

    -- Both sides of the conversation. Transcripts are never edited, and are not
    -- shown to the user: they see extracted_facts and nudges.
    CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('agent', 'family_member')),
      text TEXT NOT NULL,                  -- question asked, or original transcript
      question_id TEXT REFERENCES questions(id), -- agent only; NULL = LLM-written question
      client_id TEXT,                      -- sent by the app so a retry is not stored twice
      analysis_status TEXT CHECK (analysis_status IN ('pending', 'done', 'failed')),
      analysis TEXT CHECK (json_valid(analysis)), -- validated analyser output
      created_at INTEGER NOT NULL,
      UNIQUE (conversation_id, seq),
      UNIQUE (conversation_id, client_id),
      CHECK (role = 'family_member' OR (analysis_status IS NULL AND analysis IS NULL)),
      CHECK (role = 'agent' OR (question_id IS NULL AND analysis_status IS NOT NULL))
    );
    CREATE INDEX messages_by_question ON messages(question_id);

    -- What the analyser understood. An interpretation, not confirmed truth.
    CREATE TABLE extracted_facts (
      id TEXT PRIMARY KEY,
      relationship_id TEXT NOT NULL REFERENCES relationships(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      fact TEXT NOT NULL,
      topic TEXT NOT NULL,
      quote TEXT NOT NULL,                 -- words in the transcript that support it
      status TEXT NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'conflicting', 'superseded')),
      superseded_by TEXT REFERENCES extracted_facts(id) ON DELETE SET NULL,
      confirmed_at INTEGER,                -- NULL = unconfirmed
      created_at INTEGER NOT NULL
    );
    CREATE INDEX facts_by_relationship ON extracted_facts(relationship_id, status, created_at);
    CREATE INDEX facts_by_message ON extracted_facts(message_id);
    CREATE INDEX facts_by_replacement ON extracted_facts(superseded_by);

    -- Recommendations for the user's personal agent. Nothing here places a call.
    CREATE TABLE nudges (
      id TEXT PRIMARY KEY,
      relationship_id TEXT NOT NULL REFERENCES relationships(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('call')),
      seriousness TEXT NOT NULL CHECK (seriousness IN ('medium', 'high')),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'dismissed')),
      created_at INTEGER NOT NULL,
      resolved_at INTEGER,
      UNIQUE (message_id, kind)
    );
    CREATE INDEX nudges_by_relationship ON nudges(relationship_id, status);

    -- Existing accepted members. If someone was added to several Homes by the
    -- same user, the most recent description wins.
    INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at)
    SELECT lower(hex(randomblob(16))), m.invited_by, u.id, m.relationship, m.category, m.created_at
    FROM members m JOIN users u ON u.phone = m.phone
    WHERE m.status = 'accepted' AND m.invited_by <> u.id
      AND m.relationship IS NOT NULL AND m.category IS NOT NULL
    ORDER BY m.created_at
    ON CONFLICT (user_id, family_member_id) DO UPDATE SET type = excluded.type, category = excluded.category;
  `,

  // 3: Follow-ups that only make sense after the questions that link to them.
  `ALTER TABLE questions ADD COLUMN linked_only INTEGER NOT NULL DEFAULT 0 CHECK (linked_only IN (0, 1));`,

  // 4: Which sharing notice was agreed to, and silence that has been reported.
  `
    ALTER TABLE relationships ADD COLUMN sharing_notice_version INTEGER;
    ALTER TABLE conversations ADD COLUMN silence_noted_at INTEGER;
  `,
];

export function migrate(db: DatabaseSync, list = migrations) {
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (user_version > list.length) {
    throw new Error(`Database is at version ${user_version}, newer than this server (${list.length}).`);
  }
  for (let i = user_version; i < list.length; i++) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(list[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
