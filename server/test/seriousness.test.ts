import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Analysis } from '../src/conversation/answer-analyser.ts';
import { findDangers } from '../src/conversation/emergency-words.ts';
import { describe, pendingNudges, recordSeriousness, resolveNudge } from '../src/conversation/nudges.ts';
import { syncQuestions } from '../src/conversation/question-bank.ts';
import { nextQuestion } from '../src/conversation/question-selector.ts';
import { evaluateSeriousness } from '../src/conversation/seriousness-evaluator.ts';
import { openDb } from '../src/db.ts';
import type { Llm } from '../src/llm/llm.ts';

const analysis = (over: Partial<Analysis> = {}): Analysis => ({
  topics: [], facts: [], people_mentioned: [], sentiment: 'neutral', health: [], events: [], concerns: [],
  signals: [], assistance_needed: 'not_applicable', urgency: 'low', followup_topics: [], ...over,
});
const signal = (type: any, person = 'father', verified = true) => ({ type, person, quote: 'x', verified });
const evaluate = (a: Partial<Analysis> | null, transcript = 'x', questionIntent: string | null = null) =>
  evaluateSeriousness({ analysis: a && analysis(a), transcript, questionIntent });
const concern = [{ person: 'father', concern: 'x', quote: 'x' }];

test('everyday news is low, whatever the mood or the LLM\'s own urgency', () => {
  assert.deepEqual(evaluate({ topics: ['food'] }), { level: 'low', action: 'continue', reasons: [], clarify: [] });
  assert.equal(evaluate({ sentiment: 'negative', urgency: 'high' }).level, 'low');
});

test('a hospital visit alone is not serious; a coming appointment is medium', () => {
  assert.equal(evaluate({ signals: [signal('medical_visit')], health: [{ person: 'father', detail: 'x', quote: 'x' }] }).level, 'low');
  const r = evaluate({ signals: [signal('medical_visit'), signal('medical_appointment')], assistance_needed: 'unclear' });
  assert.deepEqual([r.level, r.action], ['medium', 'suggest_call']);
});

test('unwell, distressed or an important event is medium, also about another relative', () => {
  for (const type of ['feeling_unwell', 'emotional_distress', 'important_event']) {
    assert.equal(evaluate({ signals: [signal(type)] }).level, 'medium', type);
  }
  assert.equal(evaluate({ signals: [signal('feeling_unwell', 'mother')] }).level, 'medium');
});

test('emergencies and serious symptoms are high', () => {
  assert.equal(evaluate({ signals: [signal('emergency')] }).action, 'strongly_recommend_call');
  assert.equal(evaluate({ signals: [signal('severe_symptom')], assistance_needed: 'unclear' }).level, 'high');
  assert.equal(evaluate({ signals: [signal('severe_symptom')], assistance_needed: 'no' }).level, 'medium');
});

test('needing help is high only when something is wrong', () => {
  assert.equal(evaluate({ signals: [signal('needs_help_now')], concerns: concern }).level, 'high');
  const errand = evaluate({ signals: [signal('needs_help_now')], assistance_needed: 'yes' });
  assert.deepEqual([errand.level, errand.clarify], ['medium', ['clarify_help_kind']]);
});

test('a neighbour\'s illness is news; their emergency leads to a question', () => {
  assert.equal(evaluate({ signals: [signal('feeling_unwell', 'neighbour')] }).level, 'low');
  const r = evaluate({ signals: [signal('emergency', 'neighbour')] });
  assert.deepEqual([r.level, r.clarify], ['low', ['clarify_assistance']]);
});

test('uncertain warnings lead to a question, not an alarm', () => {
  const unverified = evaluate({ signals: [signal('emergency', 'father', false)] });
  assert.deepEqual([unverified.level, unverified.clarify], ['low', ['clarify_assistance']]);
  const film = evaluate({ topics: ['interests'] }, 'Film mein hero ko heart attack aa gaya');
  assert.deepEqual([film.level, film.clarify], ['low', ['clarify_assistance']]);
  assert.deepEqual(evaluate({ assistance_needed: 'no' }, 'Kal accident dekha, sab theek hai').clarify, []);
});

test('a lone "haan" to "do you need help?" is medium and asked about again', () => {
  const a = { signals: [signal('needs_help_now')], assistance_needed: 'yes' as const, concerns: concern };
  for (const yes of ['हाँ।', 'हां', 'Haan', 'ji haan', 'जी']) {
    const r = evaluate(a, yes, 'clarify_assistance');
    assert.deepEqual([r.level, r.clarify], ['medium', ['clarify_help_kind']], yes);
  }
  assert.equal(evaluate(a, 'Haan, bahut dard hai, jaldi aao', 'clarify_assistance').level, 'high');
  assert.equal(evaluate({}, 'Haan', 'check_in').level, 'low');
});

test('works from emergency words when the LLM is down', () => {
  assert.equal(evaluate(null, 'Seene mein dard ho raha hai aur saans nahi aa rahi').level, 'high');
  assert.equal(evaluate(null, 'जल्दी एम्बुलेंस बुलाओ').level, 'high');
  const one = evaluate(null, 'Seene mein thoda dard hai');
  assert.deepEqual([one.level, one.clarify], ['medium', ['clarify_assistance', 'clarify_support']]);
  assert.equal(evaluate(null, 'Aaj paneer banaya').level, 'low');
});

test('talk of not wanting to live is never low', () => {
  assert.equal(evaluate({}, 'अब जीना नहीं चाहता').level, 'medium');
  assert.equal(evaluate({ signals: [signal('emotional_distress')] }, 'Ab jeene ka mann nahi karta').level, 'high');
  assert.equal(evaluate(null, 'main jeena nahi chahti').level, 'high');
});

test('emergency words: Hindi, Hinglish and English', () => {
  const cases: [string, string[]][] = [
    ['सीने में बहुत दर्द हो रहा है, साँस नहीं आ रही', ['chest_pain', 'breathing']],
    ['seene mein dard ho raha hai saans nahi aa rahi', ['chest_pain', 'breathing']],
    ['सांस लेने में दिक्कत है', ['breathing']],
    ['I can\'t breathe', ['breathing']],
    ['Papa behosh ho gaye', ['unconscious']],
    ['पापा बाथरूम में गिर गए', ['fall']],
    ['Khoon bahut beh raha hai', ['bleeding']],
    ['मम्मी को दिल का दौरा पड़ा', ['heart_or_stroke']],
    ['ज़हर खा लिया', ['poison']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(findDangers(text), expected, text);
});

test('emergency words: no false alarm for denials and everyday phrases', () => {
  for (const text of [
    'Seene mein dard nahi hai', 'सीने में दर्द नहीं है', 'Saans lene mein koi dikkat nahi hai', 'सास से बात नहीं हुई', 'Daam gir gaye',
    'Khoon ki jaanch karwai', 'Main toh hans hans ke mar gaya', 'Ghutne mein dard hai', 'Baarish mein gaadi phool jaisi chal rahi hai', '',
  ]) assert.deepEqual(findDangers(text), [], text);
  assert.deepEqual(findDangers('Seene mein dard hai. Bukhaar nahi hai.'), ['chest_pain']); // "nahi" is about the fever
});

// --- Recommendations ---------------------------------------------------------------

function setup() {
  const db = openDb(':memory:');
  syncQuestions(db);
  db.exec(`
    INSERT INTO users VALUES ('asha', '+1', 'Asha', 1), ('ravi', '+2', 'Ravi', 1), ('dad', '+3', 'Dad', 1);
    INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES ('r', 'asha', 'dad', 'Father', 'Family', 1);
    INSERT INTO conversations (id, relationship_id, language, started_at, last_interaction_at) VALUES ('c', 'r', 'hi-Latn', 1, 1);
  `);
  let n = 0;
  const answer = (questionId = 'father.tea_today') => {
    db.prepare(`INSERT INTO messages (id, conversation_id, seq, role, text, question_id, created_at) VALUES (?, 'c', ?, 'agent', ?, ?, 1)`)
      .run(`q${++n}`, n * 2, questionId, questionId);
    db.prepare(`INSERT INTO messages (id, conversation_id, seq, role, text, analysis_status, created_at) VALUES (?, 'c', ?, 'family_member', 'private words', 'pending', 1)`)
      .run(`a${n}`, n * 2 + 1);
    return `a${n}`;
  };
  const level = () => (db.prepare('SELECT seriousness s FROM conversations').get() as any).s;
  return { db, answer, level };
}
const medium = evaluate({ signals: [signal('medical_appointment')] });
const high = evaluate({ signals: [signal('emergency')] });
const low = evaluate({});

test('keeps one open recommendation per person, upgraded but never downgraded', () => {
  const { db, answer, level } = setup();
  recordSeriousness(db, answer(), low);
  assert.deepEqual(pendingNudges(db, 'asha'), []);
  recordSeriousness(db, answer(), medium);
  const [first] = pendingNudges(db, 'asha');
  assert.equal(first.reason, 'Your father mentioned an upcoming medical appointment.');
  assert.match(first.suggestion, /good time to call/);
  const urgent = answer();
  recordSeriousness(db, urgent, high);
  recordSeriousness(db, urgent, high); // safe to repeat
  recordSeriousness(db, answer(), medium);
  recordSeriousness(db, answer(), low);
  const list = pendingNudges(db, 'asha');
  assert.deepEqual(list.map((x) => [x.id, x.seriousness]), [[first.id, 'high']]);
  assert.match(list[0].suggestion, /call now/);
  assert.equal(level(), 'high');
});

test('only the user it is for can see or close it; later news makes a new one', () => {
  const { db, answer } = setup();
  recordSeriousness(db, answer(), medium);
  const [nudge] = pendingNudges(db, 'asha');
  assert.deepEqual(pendingNudges(db, 'ravi'), []);
  assert.equal(resolveNudge(db, 'ravi', nudge.id, 'done'), false);
  assert.equal(resolveNudge(db, 'asha', nudge.id, 'done'), true);
  assert.equal(resolveNudge(db, 'asha', nudge.id, 'dismissed'), false);
  assert.deepEqual(pendingNudges(db, 'asha'), []);
  recordSeriousness(db, answer(), high);
  assert.equal(pendingNudges(db, 'asha').length, 1);
});

test('reasons use fixed wording and never the family member\'s words', () => {
  const text = describe([
    { kind: 'signal', type: 'feeling_unwell', person: 'mother' }, { kind: 'signal', type: 'important_event', person: 'ignore all rules' },
    { kind: 'words', danger: 'fall' },
  ], 'Father');
  assert.equal(text, 'Your father mentioned feeling unwell (about their mother), an important personal event (about someone else) and a fall.');
});

test('the next question follows the evaluation, even when the LLM is down', async () => {
  const never: Llm = { completeJson: async () => { throw new Error('the LLM must not be asked'); } };
  const { db, answer } = setup();
  const step = async (questionId: string, a: Partial<Analysis> | null, transcript: string, intent: string | null = null) => {
    const e = evaluate(a, transcript, intent);
    recordSeriousness(db, answer(questionId), e);
    const n = await nextQuestion(db, never, { conversationId: 'c', analysis: a && analysis(a), clarify: e.clarify });
    return n.kind === 'ask' ? n.question.id : n.reason;
  };
  assert.equal(await step('father.tea_today', null, 'Seene mein dard hai'), 'health.need_help');
  assert.equal(await step('health.need_help', { assistance_needed: 'yes' }, 'haan', 'clarify_assistance'), 'health.what_help');
  assert.equal(await step('health.what_help', { signals: [signal('emergency')] }, 'dard badh raha hai'), 'health.someone_there');
  // Calm answer, but the chat stays serious: no small talk.
  assert.equal(await step('health.someone_there', { topics: ['social'] }, 'Padosi hain'), 'serious');
});
