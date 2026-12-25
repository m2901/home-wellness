import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Llm } from '../llm/llm.ts';
import { VoiceError, type Audio, type SpeechToText, type TextToSpeech } from '../voice/voice.ts';
import { analyseAnswer, AnalysisError, type Analysis } from './answer-analyser.ts';
import { knownFacts, markAnalysisFailed, saveAnalysis } from './facts.ts';
import { recordSeriousness, recordSilence } from './nudges.ts';
import { spokenText, type Language } from './question-bank.ts';
import { nextQuestion, openingQuestion, type Next } from './question-selector.ts';
import { evaluateSeriousness, type Evaluation, type Level } from './seriousness-evaluator.ts';
import { NOTICE_VERSION, sharingNotice } from './sharing-notice.ts';
import { usesTum } from './tone.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const INDIA_OFFSET = 330 * MINUTE;
/** An unfinished chat can be picked up again for this long. */
const RESUME_WITHIN = DAY;
/** Silence after "do you need help?" is reported after this long. */
const SILENCE_AFTER = 10 * MINUTE;
const MAX_ANSWER_CHARS = 5000;
const MAX_AUDIO_BYTES = 5_000_000;

/** A problem to show to the person; status is the matching HTTP status. */
export class ConversationError extends Error {
  status: 400 | 403 | 404 | 409 | 413 | 422 | 429 | 503;
  constructor(status: ConversationError['status'], message: string) {
    super(message);
    this.status = status;
  }
}

export type ChatView = {
  conversationId: string;
  status: 'active' | 'ended';
  /** What to show and play: the open question or, once ended, the goodbye. */
  message: { id: string; text: string } | null;
  /** The last answer is saved but not yet understood. Call retry. */
  needsRetry: boolean;
};

type Conversation = {
  id: string; relationshipId: string; familyMemberId: string; type: string; language: Language;
  status: 'active' | 'ended'; seriousness: Level; lastInteractionAt: number;
};
type Message = {
  id: string; seq: number; role: 'agent' | 'family_member'; text: string; questionId: string | null; intent: string | null;
  analysisStatus: 'pending' | 'done' | 'failed' | null; analysis: string | null;
};

/**
 * The only part of the system that starts conversations, stores messages and
 * delivers questions. Every other module is called from here and only returns data.
 *
 * "Family member" is the person being talked to; "user" is the relative who
 * added them. Methods check that the caller is the right one of the two.
 */
export function createConversationManager(opts: {
  db: DatabaseSync;
  llm: Llm;
  stt: SpeechToText | null;
  tts: TextToSpeech | null;
  /** Per day in India: chats with one relative's agent, and with all of them. */
  limits?: { perRelationship: number; perFamilyMember: number };
  now?: () => number;
  /** For development tools: what happened inside, after each answer. */
  onProcessed?: (details: { conversationId: string; analysis: Analysis | null; evaluation: Evaluation; next: Next }) => void;
}) {
  const { db, llm, stt, tts } = opts;
  const limits = opts.limits ?? { perRelationship: 1, perFamilyMember: 2 };
  const now = opts.now ?? Date.now;
  const working = new Set<string>(); // conversations with an answer being processed

  // --- Loading, with access checks -----------------------------------------------

  function relationshipFor(familyMemberId: string, relationshipId: string) {
    const r = db.prepare(
      `SELECT r.id, r.type, r.sharing_accepted_at AS acceptedAt, r.sharing_notice_version AS version, u.name AS userName
       FROM relationships r JOIN users u ON u.id = r.user_id WHERE r.id = ? AND r.family_member_id = ?`,
    ).get(relationshipId, familyMemberId) as
      { id: string; type: string; acceptedAt: number | null; version: number | null; userName: string | null } | undefined;
    if (!r) throw new ConversationError(404, 'Chat not found.');
    return { ...r, userName: r.userName ?? 'Your relative', agreed: r.acceptedAt !== null && r.version === NOTICE_VERSION };
  }

  function conversationFor(familyMemberId: string, conversationId: string): Conversation {
    const c = db.prepare(
      `SELECT c.id, c.relationship_id AS relationshipId, r.family_member_id AS familyMemberId, r.type, c.language, c.status,
         c.seriousness, c.last_interaction_at AS lastInteractionAt
       FROM conversations c JOIN relationships r ON r.id = c.relationship_id WHERE c.id = ? AND r.family_member_id = ?`,
    ).get(conversationId, familyMemberId) as Conversation | undefined;
    if (!c) throw new ConversationError(404, 'Chat not found.');
    return c;
  }

  const lastMessage = (conversationId: string) => db.prepare(
    `SELECT m.id, m.seq, m.role, m.text, m.question_id AS questionId, q.intent, m.analysis_status AS analysisStatus, m.analysis
     FROM messages m LEFT JOIN questions q ON q.id = m.question_id WHERE m.conversation_id = ? ORDER BY m.seq DESC LIMIT 1`,
  ).get(conversationId) as Message | undefined;

  function view(familyMemberId: string, conversationId: string): ChatView {
    const c = conversationFor(familyMemberId, conversationId);
    const last = lastMessage(c.id);
    return {
      conversationId: c.id,
      status: c.status,
      message: last?.role === 'agent' ? { id: last.id, text: last.text } : null,
      needsRetry: c.status === 'active' && last?.role === 'family_member',
    };
  }

  function limitReached(familyMemberId: string, relationshipId: string) {
    const dayStart = Math.floor((now() + INDIA_OFFSET) / DAY) * DAY - INDIA_OFFSET;
    const today = db.prepare(
      `SELECT count(*) AS everyone, count(CASE WHEN c.relationship_id = ? THEN 1 END) AS thisOne
       FROM conversations c JOIN relationships r ON r.id = c.relationship_id WHERE r.family_member_id = ? AND c.started_at >= ?`,
    ).get(relationshipId, familyMemberId, dayStart) as { everyone: number; thisOne: number };
    return today.thisOne >= limits.perRelationship || today.everyone >= limits.perFamilyMember;
  }

  // --- Delivering ------------------------------------------------------------------

  /** The one place an outgoing message is created. */
  function deliver(conversationId: string, m: { id: string | null; text: string }) {
    const at = now();
    db.prepare(
      `INSERT INTO messages (id, conversation_id, seq, role, text, question_id, created_at)
       VALUES (?, ?, (SELECT coalesce(max(seq), 0) + 1 FROM messages WHERE conversation_id = ?), 'agent', ?, ?, ?)`,
    ).run(randomUUID(), conversationId, conversationId, m.text, m.id, at);
    db.prepare('UPDATE conversations SET last_interaction_at = ? WHERE id = ?').run(at, conversationId);
  }

  function goodbye(c: Conversation, serious: boolean) {
    const id = `closing.${serious ? 'serious' : 'casual'}.${usesTum(c.type) ? 'tum' : 'aap'}`;
    const row = db.prepare('SELECT text FROM question_texts WHERE question_id = ? AND language = ?').get(id, c.language) as { text: string };
    return { id, text: row.text };
  }

  // --- Processing an answer ------------------------------------------------------------

  /** Understands the saved last answer and replies. Safe to repeat after a failure or restart. */
  async function process(c: Conversation): Promise<void> {
    if (working.has(c.id)) throw new ConversationError(409, 'Your last answer is still being processed.');
    working.add(c.id);
    try {
      const answer = lastMessage(c.id);
      if (c.status !== 'active' || answer?.role !== 'family_member') return;
      const question = db.prepare(
        `SELECT m.text, q.intent FROM messages m LEFT JOIN questions q ON q.id = m.question_id WHERE m.conversation_id = ? AND m.seq = ?`,
      ).get(c.id, answer.seq - 1) as { text: string; intent: string | null };

      let analysis: Analysis | null = null;
      if (answer.analysisStatus === 'done') {
        analysis = JSON.parse(answer.analysis!) as Analysis;
      } else {
        try {
          analysis = await analyseAnswer(llm, {
            question: question.text, transcript: answer.text, relationshipType: c.type,
            knownFacts: knownFacts(db, c.relationshipId), today: new Date(now()),
          });
          saveAnalysis(db, answer.id, analysis);
        } catch (err) {
          if (!(err instanceof AnalysisError)) throw err;
          console.error(`Answer not analysed: ${err.message}`);
          markAnalysisFailed(db, answer.id);
        }
      }

      const evaluation = evaluateSeriousness({ analysis, transcript: answer.text, questionIntent: question.intent });
      const level = recordSeriousness(db, answer.id, evaluation, now());
      // Not understood: leave it for a retry, unless it holds emergency words or
      // the chat is already serious. Then carry on without the LLM.
      if (!analysis && evaluation.level === 'low' && level !== 'high') return;

      const next = await nextQuestion(db, llm, { conversationId: c.id, analysis, clarify: evaluation.clarify, now: new Date(now()) });
      // They may have stopped sharing, which ends the chat, while we were waiting.
      const { status } = db.prepare('SELECT status FROM conversations WHERE id = ?').get(c.id) as { status: string };
      if (status !== 'active') return;
      db.exec('BEGIN IMMEDIATE');
      try {
        deliver(c.id, next.kind === 'ask' ? next.question : goodbye(c, level === 'high' || !analysis));
        db.prepare('UPDATE conversations SET pending_followups = ?, status = ? WHERE id = ?')
          .run(JSON.stringify(next.pendingTopics), next.kind === 'ask' ? 'active' : 'ended', c.id);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      opts.onProcessed?.({ conversationId: c.id, analysis, evaluation, next });
    } finally {
      working.delete(c.id);
    }
  }

  const isRepeat = (conversationId: string, clientId: string) =>
    !!db.prepare('SELECT 1 FROM messages WHERE conversation_id = ? AND client_id = ?').get(conversationId, clientId);

  function checkCanAnswer(familyMemberId: string, c: Conversation) {
    if (!relationshipFor(familyMemberId, c.relationshipId).agreed) throw new ConversationError(403, 'Please read and accept the sharing notice first.');
    if (c.status !== 'active') throw new ConversationError(409, 'This chat has ended.');
    if (lastMessage(c.id)?.role !== 'agent') throw new ConversationError(409, 'Your last answer is still being processed.');
  }

  async function answer(familyMemberId: string, conversationId: string, input: { text: string; clientId: string }) {
    const c = conversationFor(familyMemberId, conversationId);
    if (!isRepeat(c.id, input.clientId)) {
      const text = input.text.trim();
      if (!text) throw new ConversationError(400, 'The answer is empty.');
      if (text.length > MAX_ANSWER_CHARS) throw new ConversationError(413, 'That answer is too long.');
      checkCanAnswer(familyMemberId, c);
      // Saved before anything else, so a failure never loses what they said.
      db.prepare(
        `INSERT INTO messages (id, conversation_id, seq, role, text, client_id, analysis_status, created_at)
         VALUES (?, ?, (SELECT max(seq) + 1 FROM messages WHERE conversation_id = ?), 'family_member', ?, ?, 'pending', ?)`,
      ).run(randomUUID(), c.id, c.id, text, input.clientId, now());
      db.prepare('UPDATE conversations SET last_interaction_at = ? WHERE id = ?').run(now(), c.id);
    }
    await process(c);
    return view(familyMemberId, c.id);
  }

  const voiceError = (err: unknown): never => {
    if (!(err instanceof VoiceError)) throw err;
    console.error(err.message);
    throw new ConversationError(503, 'Voice isn’t working right now. Try again in a moment, or type instead.');
  };

  return {
    // --- For the family member ---

    /** Relatives whose agents can talk to this person. */
    chats(familyMemberId: string) {
      const rows = db.prepare(
        `SELECT r.id AS relationshipId, u.name AS userName, r.sharing_accepted_at AS acceptedAt, r.sharing_notice_version AS version,
           (SELECT id FROM conversations WHERE relationship_id = r.id AND status = 'active') AS activeConversationId
         FROM relationships r JOIN users u ON u.id = r.user_id WHERE r.family_member_id = ? ORDER BY r.created_at`,
      ).all(familyMemberId) as { relationshipId: string; userName: string | null; acceptedAt: number | null; version: number | null; activeConversationId: string | null }[];
      return rows.map(({ acceptedAt, version, ...r }) => ({
        ...r,
        noticeAccepted: acceptedAt !== null && version === NOTICE_VERSION,
        finishedToday: !r.activeConversationId && limitReached(familyMemberId, r.relationshipId),
      }));
    },

    notice(familyMemberId: string, relationshipId: string, language: Language) {
      const r = relationshipFor(familyMemberId, relationshipId);
      return { version: NOTICE_VERSION, accepted: r.agreed, points: sharingNotice(r.userName, language) };
    },

    /** Records agreement to the version they saw. */
    acceptNotice(familyMemberId: string, relationshipId: string, version: number) {
      const r = relationshipFor(familyMemberId, relationshipId);
      if (version !== NOTICE_VERSION) throw new ConversationError(409, 'The notice has changed. Please read it again.');
      if (!r.agreed) {
        db.prepare('UPDATE relationships SET sharing_accepted_at = ?, sharing_notice_version = ? WHERE id = ?').run(now(), version, r.id);
      }
    },

    /** Ends any open chat and hides facts and history from the user until they agree again. */
    stopSharing(familyMemberId: string, relationshipId: string) {
      const r = relationshipFor(familyMemberId, relationshipId);
      db.prepare('UPDATE relationships SET sharing_accepted_at = NULL, sharing_notice_version = NULL WHERE id = ?').run(r.id);
      db.prepare(`UPDATE conversations SET status = 'ended' WHERE relationship_id = ? AND status = 'active'`).run(r.id);
    },

    /** Picks up an unfinished chat, or starts a new one within the daily limits. */
    start(familyMemberId: string, relationshipId: string, language: Language): ChatView & { resumed: boolean } {
      const r = relationshipFor(familyMemberId, relationshipId);
      if (!r.agreed) throw new ConversationError(403, 'Please read and accept the sharing notice first.');
      const at = now();
      const open = db.prepare(`SELECT id, last_interaction_at AS last FROM conversations WHERE relationship_id = ? AND status = 'active'`)
        .get(r.id) as { id: string; last: number } | undefined;
      if (open && at - open.last < RESUME_WITHIN) return { ...view(familyMemberId, open.id), resumed: true };
      if (open) db.prepare(`UPDATE conversations SET status = 'ended' WHERE id = ?`).run(open.id);

      if (limitReached(familyMemberId, r.id)) {
        throw new ConversationError(429, `That’s all for today. If you need something, please call ${r.userName}. In an emergency, call 112.`);
      }

      const question = openingQuestion(db, r.id, language, new Date(at));
      const id = randomUUID();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('INSERT INTO conversations (id, relationship_id, language, started_at, last_interaction_at) VALUES (?, ?, ?, ?, ?)')
          .run(id, r.id, language, at, at);
        deliver(id, question);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return { ...view(familyMemberId, id), resumed: false };
    },

    view,
    answer,

    /**
     * Transcribes, then treats the words as any other answer. The caller must
     * not send silent recordings: speech-to-text can turn silence into "haan".
     */
    async answerByVoice(familyMemberId: string, conversationId: string, input: { audio: Audio; clientId: string }) {
      const c = conversationFor(familyMemberId, conversationId);
      let text = '';
      if (!isRepeat(c.id, input.clientId)) {
        checkCanAnswer(familyMemberId, c);
        if (!stt) throw new ConversationError(503, 'Voice isn’t set up. Please type instead.');
        const size = input.audio.data.length;
        if (!size) throw new ConversationError(400, 'The recording is empty.');
        if (size > MAX_AUDIO_BYTES) throw new ConversationError(413, 'That recording is too large.');
        text = await stt.transcribe(input.audio).catch(voiceError);
        if (!text) throw new ConversationError(422, 'No words were heard. Please try again.');
      }
      const result = await answer(familyMemberId, c.id, { text, clientId: input.clientId });
      const saved = db.prepare('SELECT text FROM messages WHERE conversation_id = ? AND client_id = ?').get(c.id, input.clientId) as { text: string };
      return { ...result, transcript: saved.text };
    },

    async retry(familyMemberId: string, conversationId: string) {
      const c = conversationFor(familyMemberId, conversationId);
      await process(c);
      return view(familyMemberId, c.id);
    },

    /** Speaks a message already delivered in this chat. It can't speak anything else. */
    async speak(familyMemberId: string, conversationId: string, messageId: string): Promise<Audio> {
      const c = conversationFor(familyMemberId, conversationId);
      const m = db.prepare(`SELECT question_id AS id, text FROM messages WHERE id = ? AND conversation_id = ? AND role = 'agent'`)
        .get(messageId, c.id) as { id: string | null; text: string } | undefined;
      if (!m) throw new ConversationError(404, 'Message not found.');
      if (!tts) throw new ConversationError(503, 'Voice isn’t set up.');
      return tts.speak(spokenText(db, m)).catch(voiceError);
    },

    /** The family member's own record of a chat, in their own words. */
    messages(familyMemberId: string, conversationId: string) {
      const c = conversationFor(familyMemberId, conversationId);
      return db.prepare('SELECT id, role, text, created_at AS createdAt FROM messages WHERE conversation_id = ? ORDER BY seq').all(c.id) as
        { id: string; role: 'agent' | 'family_member'; text: string; createdAt: number }[];
    },

    // --- For the user ---

    /** People whose news this user can follow. */
    circle(userId: string) {
      const rows = db.prepare(
        `SELECT r.id AS relationshipId, f.name, f.phone, r.type, r.category, r.sharing_accepted_at AS acceptedAt, r.sharing_notice_version AS version,
           (SELECT max(last_interaction_at) FROM conversations WHERE relationship_id = r.id) AS lastChatAt
         FROM relationships r JOIN users f ON f.id = r.family_member_id WHERE r.user_id = ? ORDER BY r.created_at`,
      ).all(userId) as { relationshipId: string; name: string | null; phone: string; type: string; category: string; acceptedAt: number | null; version: number | null; lastChatAt: number | null }[];
      return rows.map(({ acceptedAt, version, lastChatAt, ...r }) => {
        const sharing = acceptedAt !== null && version === NOTICE_VERSION;
        const [fact] = sharing ? knownFacts(db, r.relationshipId, 1) : [];
        return {
          ...r, sharing, lastChatAt: sharing ? lastChatAt : null, latestFact: fact ? { subject: fact.subject, fact: fact.fact } : null,
        };
      });
    },

    /** Facts and chat history. Never transcripts or quotes, and nothing while sharing is off. */
    updates(userId: string, relationshipId: string) {
      const person = this.circle(userId).find((p) => p.relationshipId === relationshipId);
      if (!person) throw new ConversationError(404, 'Person not found.');
      if (!person.sharing) return { sharing: false, facts: [], chats: [] };
      const chats = db.prepare(
        `SELECT id, started_at AS startedAt, last_interaction_at AS lastInteractionAt, status, seriousness FROM conversations
         WHERE relationship_id = ? ORDER BY started_at DESC LIMIT 50`,
      ).all(relationshipId) as { id: string; startedAt: number; lastInteractionAt: number; status: string; seriousness: Level }[];
      return { sharing: true, facts: knownFacts(db, relationshipId), chats };
    },

    // --- Run regularly ---

    /** Tells the user when someone stops replying after being asked if they need help. */
    checkSilence(): number {
      const silent = db.prepare(
        `SELECT c.id FROM conversations c
         JOIN messages m ON m.conversation_id = c.id AND m.seq = (SELECT max(seq) FROM messages WHERE conversation_id = c.id)
         JOIN questions q ON q.id = m.question_id
         WHERE c.status = 'active' AND c.silence_noted_at IS NULL AND m.role = 'agent' AND q.intent LIKE 'clarify%' AND m.created_at <= ?`,
      ).all(now() - SILENCE_AFTER) as { id: string }[];
      for (const { id } of silent) recordSilence(db, id, now());
      return silent.length;
    },
  };
}

export type ConversationManager = ReturnType<typeof createConversationManager>;
