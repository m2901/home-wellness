import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Analysis } from '../src/conversation/answer-analyser.ts';
import { checkFollowup } from '../src/conversation/question-chooser.ts';
import { syncQuestions } from '../src/conversation/question-bank.ts';
import { nextQuestion, openingQuestion } from '../src/conversation/question-selector.ts';
import { openDb } from '../src/db.ts';
import { LlmError, type Llm } from '../src/llm/llm.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-25T06:00:00Z');

const analysis = (over: Partial<Analysis> = {}): Analysis => ({
  topics: [], facts: [], people_mentioned: [], sentiment: 'neutral', health: [], events: [], concerns: [],
  signals: [], assistance_needed: 'not_applicable', urgency: 'low', followup_topics: [], ...over,
});
const facts: Analysis['facts'] =
  [{ subject: 'x', fact: 'Something', topic: 'daily_life', quote: 'x', relation: 'new', known_fact: null }];
const signal = (type: any, person = 'father', verified = true) => ({ type, person, quote: 'x', verified });

/** The LLM is down: these tests show what code alone would ask. */
const noLlm: Llm = { completeJson: async () => { throw new LlmError('down', { retryable: true }); } };
const forbidden: Llm = { completeJson: async () => { throw new Error('the LLM must not be asked'); } };
const llmSaying = (question: string): Llm => ({ completeJson: async () => ({ choice: null, question }) });
/** Picks the candidate with this wording, and records what it was shown. */
const llmPicking = (text: string, seen: any[] = []): Llm => ({
  completeJson: async ({ user }) => {
    const input = JSON.parse(user);
    seen.push(input);
    return { choice: input.candidates.find((c: any) => c.question === text)?.ref ?? 'c99', question: null };
  },
});

function setup() {
  const db = openDb(':memory:');
  syncQuestions(db);
  db.exec(`
    INSERT INTO users VALUES ('asha', '+1', 'Asha', 1), ('ravi', '+2', 'Ravi', 1), ('mum', '+3', 'Mum', 1), ('dad', '+4', 'Dad', 1);
    INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES
      ('mum', 'asha', 'mum', 'Mother', 'Family', 1), ('mum-ravi', 'ravi', 'mum', 'Mother', 'Family', 1),
      ('dad', 'asha', 'dad', 'Father', 'Family', 1);
  `);
  let n = 0;
  /** Adds a conversation. Each question gets an answer; the last answer carries the analysis. */
  function chat(relationshipId: string, questionIds: (string | null)[], opts: { at?: number; pending?: string[]; analysis?: Analysis; unanswered?: boolean } = {}) {
    const id = `c${++n}`;
    const at = opts.at ?? NOW.getTime();
    db.prepare(`INSERT INTO conversations (id, relationship_id, language, status, pending_followups, started_at, last_interaction_at)
      VALUES (?, ?, 'hi-Latn', 'ended', ?, ?, ?)`).run(id, relationshipId, JSON.stringify(opts.pending ?? []), at, at);
    let seq = 0;
    questionIds.forEach((q, i) => {
      const text = q
        ? (db.prepare(`SELECT text FROM question_texts WHERE question_id = ? AND language = 'hi-Latn'`).get(q) as any).text
        : 'Invented?';
      db.prepare(`INSERT INTO messages (id, conversation_id, seq, role, text, question_id, created_at) VALUES (?, ?, ?, 'agent', ?, ?, ?)`)
        .run(`${id}q${i}`, id, ++seq, text, q, at);
      if (opts.unanswered) return;
      db.prepare(`INSERT INTO messages (id, conversation_id, seq, role, text, analysis_status, analysis, created_at) VALUES (?, ?, ?, 'family_member', 'answer', ?, ?, ?)`)
        .run(`${id}a${i}`, id, ++seq, opts.analysis ? 'done' : 'pending', opts.analysis ? JSON.stringify(opts.analysis) : null, at);
    });
    return id;
  }
  const next = async (conversationId: string, a: Partial<Analysis> | null, llm = noLlm) => {
    const r = await nextQuestion(db, llm, { conversationId, analysis: a && analysis(a), now: NOW });
    return { ...r, id: r.kind === 'ask' ? r.question.id : null, text: r.kind === 'ask' ? r.question.text : null };
  };
  return { db, chat, next };
}

test('spec example 1: paneer leads to "Papa ko pasand aaya?"', async () => {
  const { chat, next } = setup();
  const r = await next(chat('mum', ['mother.cooked_today']),
    { topics: ['food', 'father'], people_mentioned: ['father'], facts, followup_topics: ['father', 'food'] });
  assert.deepEqual([r.id, r.text, r.reason], ['mother.father_enjoyed', 'Papa ko pasand aaya?', 'linked']);
  assert.deepEqual(r.pendingTopics, ['food']);
});

test('spec example 2: a hospital visit leads to "Doctor ne kya kaha?"', async () => {
  const { chat, next } = setup();
  const r = await next(chat('dad', ['father.tea_today']), {
    topics: ['health'], facts, signals: [signal('medical_appointment'), signal('medical_visit')],
    assistance_needed: 'unclear', followup_topics: ['health'],
  });
  assert.deepEqual([r.id, r.reason], ['health.doctor_said', 'signal']);
});

test('does not ask about Papa unless he came up along with the food', async () => {
  const { chat, next } = setup();
  assert.equal((await next(chat('mum', ['mother.cooked_today']), { topics: ['food'], facts })).id, 'mother.family_enjoyed');
  const away = await next(chat('mum', ['mother.cooked_today']), { topics: ['father'], people_mentioned: ['father'], facts });
  assert.notEqual(away.id, 'mother.father_enjoyed');
});

test('health as a topic alone never leads to a health question', async () => {
  const { chat, next } = setup();
  const r = await next(chat('dad', ['father.tea_today']), { topics: ['health'], facts, followup_topics: ['health'] });
  assert.ok(!r.id?.startsWith('health.'), String(r.id));
});

test('an emergency asks about help first, even if unverified, then stops without small talk', async () => {
  const { chat, next } = setup();
  const signals = [signal('feeling_unwell'), signal('emergency', 'father', false)];
  const a = { topics: ['food' as const], facts, signals };
  assert.equal((await next(chat('dad', ['father.tea_today']), a)).id, 'health.need_help');
  assert.equal((await next(chat('dad', ['father.tea_today', 'health.need_help']), a)).id, 'health.someone_there');
  const done = await next(chat('dad', ['father.tea_today', 'health.need_help', 'health.someone_there', 'health.how_now']), a);
  assert.deepEqual([done.kind, done.reason], ['end', 'serious']);
});

test('illness: asks how they are, then whether they need help, without consulting the LLM', async () => {
  const { chat, next } = setup();
  const a = { facts, signals: [signal('feeling_unwell')], assistance_needed: 'unclear' as const };
  assert.equal((await next(chat('dad', ['father.tea_today']), a, forbidden)).id, 'health.how_now');
  assert.equal((await next(chat('dad', ['father.tea_today', 'health.how_now']), a, forbidden)).id, 'health.need_help');
});

test('a sad event gets a gentle question; a happy one gets a planning question', async () => {
  const { chat, next } = setup();
  const event = { topics: ['event' as const], facts, signals: [signal('important_event')] };
  assert.equal((await next(chat('dad', ['father.tea_today']), { ...event, sentiment: 'negative' })).id, 'health.feeling_now');
  assert.equal((await next(chat('dad', ['father.tea_today']), { ...event, sentiment: 'positive' })).id, 'any.event_prep');
});

test('never repeats a question in a conversation', async () => {
  const { chat, next } = setup();
  const a = { topics: ['food' as const, 'father' as const], people_mentioned: ['father'], facts };
  const asked = ['mother.cooked_today'];
  for (;;) {
    const r = await next(chat('mum', asked, { at: NOW.getTime() - 5 * DAY }), a, llmSaying('bad'));
    if (r.kind === 'end') break;
    assert.ok(!asked.includes(r.id!), `${r.id} repeated`);
    asked.push(r.id!);
  }
  assert.ok(asked.length <= 5, 'stays within the limit');
});

test('skips a follow-up answered recently, even to another relative, but not an unanswered or old one', async () => {
  const a = { topics: ['food' as const, 'father' as const], people_mentioned: ['father'], facts };
  const cases: [object, string][] = [
    [{ at: NOW.getTime() - DAY }, 'mother.family_enjoyed'],
    [{ at: NOW.getTime() - DAY, unanswered: true }, 'mother.father_enjoyed'],
    [{ at: NOW.getTime() - 5 * DAY }, 'mother.father_enjoyed'],
  ];
  for (const [opts, expected] of cases) {
    const { chat, next } = setup();
    chat('mum-ravi', ['mother.father_enjoyed'], opts);
    assert.equal((await next(chat('mum', ['mother.cooked_today']), a)).id, expected);
  }
});

test('a flat answer changes the subject early on, then the chat ends', async () => {
  const { chat, next } = setup();
  const early = await next(chat('mum', ['mother.cooked_today']), { topics: ['food'] });
  // A linked follow-up still fits the topic, so use an answer with no topic at all.
  assert.equal(early.kind, 'ask');
  const flat = await next(chat('dad', ['father.tea_today']), {});
  assert.deepEqual([flat.kind, flat.reason], ['ask', 'new_subject']);
  const late = await next(chat('dad', ['father.tea_today', 'father.watching', 'father.friends', 'any.day']), {});
  assert.deepEqual([late.kind, late.reason], ['end', 'nothing_left']);
});

test('returns to a topic mentioned earlier', async () => {
  const { chat, next } = setup();
  const r = await next(chat('dad', ['father.tea_today', 'any.how_was_it', 'father.watching'], { pending: ['travel'] }), {});
  assert.deepEqual([r.id, r.reason, r.pendingTopics], ['any.trip', 'pending', []]);
});

test('ends when the answer could not be analysed', async () => {
  const { chat, next } = setup();
  assert.deepEqual((await next(chat('dad', ['father.tea_today']), null)).reason, 'not_understood');
});

// --- Choosing with the LLM ---------------------------------------------------------

const food = { topics: ['food' as const], facts, followup_topics: ['food' as const] };

test('the LLM sees the conversation and picks from allowed questions only', async () => {
  const { chat, next } = setup();
  const seen: any[] = [];
  const r = await next(chat('mum', ['mother.cooked_today']), food, llmPicking('Aajkal aap kya dekh rahi hain?', seen));
  assert.deepEqual([r.id, r.reason], ['mother.watching', 'new_subject']);
  assert.deepEqual(seen[0].conversation, [{ question: 'Aaj kya banaya aapne?', answer: 'answer' }]);
  const offered = seen[0].candidates.map((c: any) => c.question);
  assert.ok(!offered.includes('Aaj kya banaya aapne?'), 'already asked');
  assert.ok(!offered.some((q: string) => /doctor|tabiyat|madad/i.test(q)), 'health is never offered');
  assert.ok(!offered.includes('Khane mein kya tha?'), 'repeats what was cooked');
});

test('uses a question the LLM wrote, up to three per conversation', async () => {
  const { chat, next } = setup();
  const r = await next(chat('dad', ['father.tea_today']), food, llmSaying('Cricket mein kaun jeeta?'));
  assert.deepEqual([r.id, r.text, r.reason], [null, 'Cricket mein kaun jeeta?', 'generated']);
  const full = await next(chat('dad', [null, null, null]), food, llmSaying('Cricket mein kaun jeeta?'));
  assert.notEqual(full.reason, 'generated');
});

test('falls back to a safe question when the LLM fails, breaks a rule or names an unknown candidate', async () => {
  const { chat, next } = setup();
  const junk: Llm = { completeJson: async () => null };
  for (const llm of [noLlm, junk, llmSaying('Doctor ne kya bola?'), llmSaying('Invented?'), llmPicking('not offered')]) {
    const r = await next(chat('mum', ['mother.cooked_today', null]), {}, llm);
    assert.equal(r.kind, 'ask');
    assert.ok(r.id);
    assert.ok(!['any.then_what', 'any.what_ate'].includes(r.id));
  }
});

test('rules for LLM questions', () => {
  const father = { relationshipType: 'Father', language: 'hi-Latn' } as const;
  const friend = { relationshipType: 'Friend', language: 'hi' } as const;
  for (const ok of ['Match mein kaun jeeta?', 'Aapko kaun sa gaana pasand aaya?', 'Aapas mein kya khela?']) {
    assert.equal(checkFollowup(ok, father), ok);
  }
  assert.ok(checkFollowup('तुम्हें कौन सा गाना पसंद आया?', friend));
  assert.ok(checkFollowup('आपस में क्या खेला?', friend));
  const bad = [
    'Tumhe kaun sa gaana pasand aaya?', 'Kaun jeeta? Kitne run bane?', 'Bahut achha.', 'मैच कैसा था?', 'Kya?',
    'Kitne paise lage?', 'Aapki tabiyat kaisi hai?', 'Visit http://x.co?', 'Yeh ' + 'bahut '.repeat(20) + 'hai?',
  ];
  for (const text of bad) assert.equal(checkFollowup(text, father), null, text);
  assert.equal(checkFollowup('आपको कौन सा गाना पसंद आया?', friend), null);
});

// --- Starting a conversation ---------------------------------------------------------

test('openers rotate, and skip ones another relative just asked', () => {
  const { db, chat } = setup();
  const open = () => openingQuestion(db, 'mum', 'hi-Latn', NOW).id!;
  assert.equal(open(), 'mother.cooked_today');
  chat('mum-ravi', ['mother.cooked_today'], { at: NOW.getTime() - DAY });
  assert.equal(open(), 'mother.rest');
  // With everything asked lately, the oldest comes back.
  const rest = ['mother.rest', 'mother.watching', 'mother.neighbours', 'any.day', 'any.whats_new'];
  rest.forEach((q, i) => chat('mum', [q], { at: NOW.getTime() - (i === 2 ? 2 : 0.5) * DAY }));
  assert.equal(open(), 'mother.neighbours');
});

test('checks back once after someone was unwell, but only for the relative they told', () => {
  const { db, chat } = setup();
  const unwell = analysis({ signals: [signal('feeling_unwell', 'mother')] });
  chat('mum', ['mother.cooked_today'], { at: NOW.getTime() - 2 * DAY, analysis: unwell });
  assert.equal(openingQuestion(db, 'mum', 'hi-Latn', NOW).id, 'health.how_now');
  assert.ok(!openingQuestion(db, 'mum-ravi', 'hi-Latn', NOW).id!.startsWith('health.'));
  chat('mum', ['health.how_now'], { at: NOW.getTime() - DAY });
  assert.ok(!openingQuestion(db, 'mum', 'hi-Latn', NOW).id!.startsWith('health.'));
});

test('does not check back about someone else\'s illness, or after a week', () => {
  const { db, chat } = setup();
  chat('mum', ['mother.rest'], { at: NOW.getTime() - DAY, analysis: analysis({ signals: [signal('feeling_unwell', 'neighbour')] }) });
  chat('mum', ['mother.rest'], { at: NOW.getTime() - 8 * DAY, analysis: analysis({ signals: [signal('feeling_unwell', 'mother')] }) });
  assert.ok(!openingQuestion(db, 'mum', 'hi-Latn', NOW).id!.startsWith('health.'));
});
