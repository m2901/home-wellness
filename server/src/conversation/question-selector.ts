import type { DatabaseSync } from 'node:sqlite';
import type { Llm } from '../llm/llm.ts';
import type { Analysis, Signal } from './answer-analyser.ts';
import { chooseQuestion } from './question-chooser.ts';
import {
  ageGroupFor, eligibleQuestions, followupsOf, type Language, type Question,
} from './question-bank.ts';
import type { Topic } from './questions.ts';
import type { Level } from './seriousness-evaluator.ts';

const DAY = 24 * 60 * 60 * 1000;
/** Small talk stops here; serious topics may go a little further. */
const MAX_QUESTIONS = 5;
const MAX_QUESTIONS_SERIOUS = 8;
/** Up to this many questions, a dry topic leads to a new one instead of goodbye. */
const CHANGE_SUBJECT_BEFORE = 4;
/** LLM-written questions allowed per conversation. */
const MAX_WRITTEN = 3;
const MAX_CANDIDATES = 12;
/** Casual questions answered this recently are not asked again, whichever relative asked. */
const FOLLOWUP_COOLDOWN = 2 * DAY;
const OPENER_COOLDOWN = 3 * DAY;
const HEALTH_CHECK_BACK = 7 * DAY;

type SignalType = Signal['type'];

// Most serious first. For each, what to find out, in order.
const SIGNAL_INTENTS: [SignalType, string[]][] = [
  ['emergency', ['clarify_assistance', 'clarify_support']],
  ['needs_help_now', ['clarify_assistance', 'clarify_support']],
  ['severe_symptom', ['clarify_assistance', 'clarify_support', 'health_status']],
  ['emotional_distress', ['emotional_support', 'clarify_support']],
  ['medical_visit', ['health_doctor', 'health_status']],
  ['feeling_unwell', ['health_status', 'clarify_assistance']],
  ['medical_appointment', ['health_appointment', 'health_status']],
];
/** After these, small talk would be tactless: ask what matters, then stop. */
const GRAVE: SignalType[] = ['emergency', 'needs_help_now', 'severe_symptom', 'emotional_distress'];
/** Delicate or person-specific: only ever asked through signals or links. */
const NOT_FREE_TOPICS: Topic[] = ['health', 'father', 'mother'];

type Reason = 'signal' | 'linked' | 'topic' | 'pending' | 'new_subject';
type Ask = { kind: 'ask'; question: Question; reason: Reason };
export type Selection =
  | Ask
  /** Any of these is allowed: the LLM picks the most natural. The fallback is for when it can't. */
  | { kind: 'choose'; candidates: Ask[]; fallback: Ask | { kind: 'end'; reason: 'nothing_left' } }
  | { kind: 'end'; reason: 'not_understood' | 'serious' | 'limit' | 'nothing_left' };

export type SelectorInput = {
  /** Null if the answer could not be analysed. */
  analysis: Analysis | null;
  /** From the Seriousness Evaluator: intents to ask about first. */
  clarify: string[];
  /** The conversation's level so far. After "high" there is no more small talk. */
  level: Level;
  currentTopic: Topic | null;
  /** Follow-ups linked to the current question. */
  linked: Question[];
  /** Every follow-up and opener that suits this person. */
  followups: Question[];
  openers: Question[];
  askedCount: number;
  /** True if it was asked in this conversation. */
  isAsked: (q: Question) => boolean;
  /** True if this person answered it recently, in any conversation. */
  isRecent: (q: Question) => boolean;
  pendingTopics: Topic[];
};

/** The signals to act on, including ones implied by the rest of the analysis. */
function signalTypes(a: Analysis): Set<SignalType> {
  const types = new Set(a.signals.map((s) => s.type));
  if (a.assistance_needed === 'yes') types.add('needs_help_now');
  // A wedding and a bereavement are both important events; tone tells them apart.
  if (types.has('important_event') && a.sentiment === 'negative') types.add('emotional_distress');
  return types;
}

const byPriority = (a: Question, b: Question) => b.priority - a.priority || a.id.localeCompare(b.id);

/** Decides what may be asked next. Pure: no database, no LLM. */
export function selectNext(input: SelectorInput): Selection {
  const { analysis: a } = input;
  const grave = input.level === 'high';
  if (input.askedCount >= MAX_QUESTIONS_SERIOUS) return { kind: 'end', reason: grave ? 'serious' : 'limit' };

  // 1. Anything serious comes first, and ignores cooldowns.
  const signals = a ? signalTypes(a) : new Set<SignalType>();
  const intents = [...input.clarify];
  if (grave) intents.push('clarify_assistance', 'clarify_support');
  intents.push(...SIGNAL_INTENTS.filter(([type]) => signals.has(type)).flatMap(([, list]) => list));
  if (a?.assistance_needed === 'unclear' && !intents.length && a.concerns.length) intents.push('clarify_assistance');
  for (const intent of intents) {
    const question = input.followups.filter((q) => q.intent === intent && !input.isAsked(q)).sort(byPriority)[0];
    if (question) return { kind: 'ask', question, reason: 'signal' };
  }
  if (grave || GRAVE.some((type) => signals.has(type))) return { kind: 'end', reason: 'serious' };
  if (!a) return { kind: 'end', reason: 'not_understood' };
  if (input.askedCount >= MAX_QUESTIONS) return { kind: 'end', reason: 'limit' };

  // "Is there too much work?" is wrong right after getting, or losing, a job.
  const bigNews = signals.has('important_event');
  const fresh = (q: Question) =>
    !input.isAsked(q) && !input.isRecent(q) && !(bigNews && ['work_update', 'study_update'].includes(q.intent));
  const free = (t: Topic) => !NOT_FREE_TOPICS.includes(t);

  // 2. Follow-ups written for this question, if the answer touched their topic.
  const talkedAbout = new Set<string>([...a.topics, ...a.followup_topics, ...a.people_mentioned]);
  const linked = input.linked.filter((q) => {
    if (!fresh(q) || q.topic === 'health' || !talkedAbout.has(q.topic)) return false;
    // "Papa ko pasand aaya?" needs Papa and the food, not just Papa.
    return free(q.topic) || (input.currentTopic !== null && talkedAbout.has(input.currentTopic));
  }).sort(byPriority);

  // 3. Other follow-ups on what they said now, then on what they mentioned earlier.
  const onTopic = (topics: Topic[]) => topics.filter(free).flatMap((topic) =>
    input.followups.filter((q) => q.topic === topic && !q.linkedOnly && fresh(q)).sort(byPriority));
  const now = a.facts.length ? onTopic([...new Set([...a.followup_topics, ...a.topics])]) : [];
  const earlier = onTopic(input.pendingTopics);

  // 4. A new subject.
  const openers = input.askedCount < CHANGE_SUBJECT_BEFORE
    ? input.openers.filter((q) => fresh(q) && q.topic !== input.currentTopic && !a.topics.includes(q.topic))
    : [];

  const candidates: Ask[] = [];
  const add = (list: Question[], reason: Reason) => {
    for (const question of list) {
      if (!candidates.some((c) => c.question.id === question.id)) candidates.push({ kind: 'ask', question, reason });
    }
  };
  add(linked, 'linked');
  add(now, 'topic');
  add(earlier, 'pending');
  add(openers, 'new_subject');
  // "Tell me more" only works if it suits what was said, which code can't judge.
  const safe = candidates.find((c) => c.reason !== 'linked' || c.question.intent !== 'tell_more');
  return {
    kind: 'choose',
    candidates: candidates.slice(0, MAX_CANDIDATES),
    fallback: safe ?? { kind: 'end', reason: 'nothing_left' },
  };
}

// --- Database side -------------------------------------------------------------

export type NextQuestion = { id: string | null; text: string; topic: Topic };
export type Next =
  | { kind: 'ask'; question: NextQuestion; reason: string; pendingTopics: Topic[] }
  | { kind: 'end'; reason: string; pendingTopics: Topic[] };

/** Same wording counts as the same question: "child.work" and "brother.work" sound identical. */
const matcher = (rows: { id: string | null; text: string }[]) => {
  const seen = new Set(rows.flatMap((r) => (r.id ? [r.id, r.text] : [r.text])));
  return (q: { id: string | null; text: string }) => (q.id !== null && seen.has(q.id)) || seen.has(q.text);
};

/**
 * Questions this person has answered lately, from all their relatives' agents.
 * Used only to avoid repeats: nothing they said to one relative reaches another.
 */
function answeredSince(db: DatabaseSync, relationshipId: string, since: number) {
  return db.prepare(
    `SELECT m.question_id AS id, m.text, max(m.created_at) AS at FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     JOIN relationships r ON r.id = c.relationship_id
     WHERE r.family_member_id = (SELECT family_member_id FROM relationships WHERE id = ?)
       AND m.role = 'agent' AND m.created_at >= ?
       AND EXISTS (SELECT 1 FROM messages a WHERE a.conversation_id = m.conversation_id
                   AND a.role = 'family_member' AND a.seq = m.seq + 1)
     GROUP BY m.question_id, m.text`,
  ).all(relationshipId, since) as { id: string | null; text: string; at: number }[];
}

/** Chooses how to start a conversation. */
export function openingQuestion(
  db: DatabaseSync, relationshipId: string, language: Language, now = new Date(),
): NextQuestion {
  const { type } = db.prepare('SELECT type FROM relationships WHERE id = ?').get(relationshipId) as { type: string };
  const suits = { relationshipType: type, ageGroup: ageGroupFor(db, relationshipId, now), language };
  const history = answeredSince(db, relationshipId, 0);
  const lastAsked = (q: Question) =>
    Math.max(0, ...history.filter((h) => h.id === q.id || h.text === q.text).map((h) => h.at));

  // They told this user they were unwell lately, and nobody has checked back.
  const analyses = db.prepare(
    `SELECT m.analysis, m.created_at AS at FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.relationship_id = ? AND m.analysis_status = 'done' AND m.created_at >= ? ORDER BY m.created_at DESC`,
  ).all(relationshipId, now.getTime() - HEALTH_CHECK_BACK) as { analysis: string; at: number }[];
  const unwell = analyses.find(({ analysis }) =>
    (JSON.parse(analysis) as Analysis).signals.some((s) => s.verified && s.person.toLowerCase() === type.toLowerCase()
      && ['severe_symptom', 'feeling_unwell', 'medical_visit', 'medical_appointment'].includes(s.type)));
  if (unwell) {
    const checkBack = eligibleQuestions(db, { ...suits, kind: 'followup', topics: ['health'] })
      .find((q) => q.intent === 'health_status');
    if (checkBack && lastAsked(checkBack) < unwell.at) return checkBack;
  }

  const openers = eligibleQuestions(db, { ...suits, kind: 'opener' });
  const rested = openers.find((q) => lastAsked(q) < now.getTime() - OPENER_COOLDOWN);
  const question = rested ?? [...openers].sort((a, b) => lastAsked(a) - lastAsked(b))[0];
  if (!question) throw new Error(`No opening question for ${type} in ${language}. Has the question bank been loaded?`);
  return question;
}

/** Chooses what to ask after the latest answer. */
export async function nextQuestion(db: DatabaseSync, llm: Llm, opts: {
  conversationId: string;
  analysis: Analysis | null;
  /** From evaluateSeriousness. Record the level first with recordSeriousness. */
  clarify?: string[];
  now?: Date;
}): Promise<Next> {
  const { conversationId, analysis } = opts;
  const now = opts.now ?? new Date();
  const c = db.prepare(
    `SELECT c.relationship_id AS relationshipId, c.language, c.pending_followups AS pending, c.seriousness AS level, r.type
     FROM conversations c JOIN relationships r ON r.id = c.relationship_id WHERE c.id = ?`,
  ).get(conversationId) as { relationshipId: string; language: Language; pending: string; level: Level; type: string };
  const asked = db.prepare(
    `SELECT m.question_id AS id, m.text, q.topic FROM messages m LEFT JOIN questions q ON q.id = m.question_id
     WHERE m.conversation_id = ? AND m.role = 'agent' ORDER BY m.seq`,
  ).all(conversationId) as { id: string | null; text: string; topic: Topic | null }[];
  const current = asked.at(-1);
  const suits = { relationshipType: c.type, ageGroup: ageGroupFor(db, c.relationshipId, now), language: c.language };
  const isAsked = matcher(asked);
  const isRecent = matcher(answeredSince(db, c.relationshipId, now.getTime() - FOLLOWUP_COOLDOWN));
  const pendingTopics = JSON.parse(c.pending) as Topic[];

  const input: SelectorInput = {
    analysis,
    clarify: opts.clarify ?? [],
    level: c.level,
    currentTopic: current?.topic ?? null,
    linked: current?.id ? followupsOf(db, current.id, c.language) : [],
    followups: eligibleQuestions(db, { ...suits, kind: 'followup' }),
    openers: eligibleQuestions(db, { ...suits, kind: 'opener' }),
    askedCount: asked.length,
    isAsked,
    isRecent,
    pendingTopics,
  };
  const remaining = (used?: Topic) =>
    [...new Set([...pendingTopics, ...(analysis?.followup_topics ?? [])])]
      .filter((t) => t !== used && !NOT_FREE_TOPICS.includes(t)).slice(0, 5);

  let selection = selectNext(input);
  if (selection.kind === 'choose') {
    const { candidates, fallback } = selection;
    const messages = db.prepare('SELECT role, text FROM messages WHERE conversation_id = ? ORDER BY seq')
      .all(conversationId) as { role: string; text: string }[];
    const conversation = messages.flatMap((m, i) =>
      (m.role === 'agent' && messages[i + 1]?.role === 'family_member' ? [{ question: m.text, answer: messages[i + 1].text }] : []));
    const pick = await chooseQuestion(llm, {
      relationshipType: c.type,
      language: c.language,
      conversation,
      candidates: candidates.map((x) => ({ text: x.question.text, newSubject: x.reason === 'new_subject' })),
      mayWrite: asked.filter((q) => q.id === null).length < MAX_WRITTEN,
    });
    if (pick && 'written' in pick && !isAsked({ id: null, text: pick.written })) {
      const topic = analysis?.followup_topics.find((t) => !NOT_FREE_TOPICS.includes(t)) ?? 'daily_life';
      return { kind: 'ask', question: { id: null, text: pick.written, topic }, reason: 'generated', pendingTopics: remaining(topic) };
    }
    selection = pick && 'candidate' in pick ? candidates[pick.candidate] : fallback;
  }
  if (selection.kind === 'ask') {
    const { id, text, topic } = selection.question;
    return { kind: 'ask', question: { id, text, topic }, reason: selection.reason, pendingTopics: remaining(topic) };
  }
  return { kind: 'end', reason: selection.reason, pendingTopics: remaining() };
}
