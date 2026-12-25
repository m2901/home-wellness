import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyseAnswer, analysisJsonSchema, AnalysisError } from '../src/conversation/answer-analyser.ts';
import { knownFacts, markAnalysisFailed, saveAnalysis } from '../src/conversation/facts.ts';
import { openDb } from '../src/db.ts';
import { createGroq } from '../src/llm/groq.ts';
import { LlmError, type Llm, type LlmRequest } from '../src/llm/llm.ts';

const empty = {
  topics: [], facts: [], people_mentioned: [], sentiment: 'neutral', health: [], events: [], concerns: [],
  signals: [], assistance_needed: 'not_applicable', urgency: 'low', followup_topics: [],
};
const fact = (over = {}) => ({
  subject: 'mother', fact: 'Cooked paneer today', topic: 'food', quote: 'paneer banaya', relation: 'new', known_fact: null, ...over,
});

/** Replies in order; an Error is thrown instead of returned. */
function fakeLlm(...replies: unknown[]) {
  const requests: LlmRequest[] = [];
  const llm: Llm = {
    async completeJson(request) {
      requests.push(request);
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return { llm, requests };
}
const input = {
  question: 'Aaj kya banaya aapne?', transcript: 'Aaj paneer banaya. Papa bol rahe the!', relationshipType: 'Mother',
  knownFacts: [], retryDelayMs: 0,
};

test('returns validated information and tells the model the context', async () => {
  const { llm, requests } = fakeLlm({ ...empty, topics: ['food', 'food'], people_mentioned: ['Father '], facts: [fact()] });
  const result = await analyseAnswer(llm, {
    ...input, knownFacts: [{ id: 'secret-id', subject: 'mother', fact: 'Likes tea' }], today: new Date('2026-12-24T20:00:00Z'),
  });
  assert.deepEqual(result.topics, ['food']);
  assert.deepEqual(result.people_mentioned, ['father']);
  assert.equal(result.facts.length, 1);
  const sent = JSON.parse(requests[0].user);
  assert.equal(sent.today, '2026-12-25 (Friday)'); // already the 25th in India
  assert.equal(sent.speaker_is, 'mother');
  assert.deepEqual(sent.known_facts, [{ ref: 'k1', subject: 'mother', fact: 'Likes tea' }]);
});

test('drops facts whose quote is not in the answer, ignoring case and punctuation', async () => {
  const { llm } = fakeLlm({
    ...empty,
    facts: [fact({ quote: 'PANEER  banaya, papa' }), fact({ quote: 'biryani banayi' }), fact({ quote: 'pan' }), fact({ quote: '...' })],
  });
  assert.equal((await analyseAnswer(llm, input)).facts.length, 1);
});

test('matches Hindi quotes including vowel signs', async () => {
  const { llm } = fakeLlm({ ...empty, facts: [fact({ quote: 'अस्पताल गया था' }), fact({ quote: 'अस्पताल गयी थी' })] });
  const result = await analyseAnswer(llm, { ...input, transcript: 'आज अस्पताल गया था। डॉक्टर ने बुलाया है।' });
  assert.deepEqual(result.facts.map((f) => f.quote), ['अस्पताल गया था']);
});

test('keeps an unsupported warning signal, marked unverified', async () => {
  const signal = { type: 'emergency', person: 'mother' };
  const { llm } = fakeLlm({ ...empty, signals: [{ ...signal, quote: 'paneer' }, { ...signal, quote: 'gir gayi' }] });
  assert.deepEqual((await analyseAnswer(llm, input)).signals.map((s) => s.verified), [true, false]);
});

test('names the speaker by relationship when the model writes "speaker"', async () => {
  const { llm } = fakeLlm({
    ...empty, facts: [fact({ subject: 'Speaker' })], signals: [{ type: 'feeling_unwell', person: 'speaker', quote: 'paneer' }],
  });
  const result = await analyseAnswer(llm, input);
  assert.deepEqual([result.facts[0].subject, result.signals[0].person], ['mother', 'mother']);
});

test('clears impossible event dates', async () => {
  const event = { description: 'x', quote: 'paneer' };
  const { llm } = fakeLlm({
    ...empty, events: [{ ...event, date: '2026-12-27' }, { ...event, date: '2026-02-30' }, { ...event, date: 'Sunday' }],
  });
  assert.deepEqual((await analyseAnswer(llm, input)).events.map((e) => e.date), ['2026-12-27', null, null]);
});

test('maps references to known facts, and treats bad references as new', async () => {
  const { llm } = fakeLlm({
    ...empty,
    facts: [fact({ relation: 'updates', known_fact: 'k1' }), fact({ relation: 'updates', known_fact: 'k9' }), fact({ relation: 'repeats' })],
  });
  const { facts } = await analyseAnswer(llm, { ...input, knownFacts: [{ id: 'id-1', subject: 'mother', fact: 'x' }] });
  assert.deepEqual(facts.map((f) => [f.relation, f.known_fact]), [['updates', 'id-1'], ['new', null], ['new', null]]);
});

test('retries once on a bad reply or temporary error, then gives up', async () => {
  const temporary = () => new LlmError('busy', { retryable: true });
  for (const bad of [{ topics: 'food' }, null, temporary()]) {
    assert.equal((await analyseAnswer(fakeLlm(bad, empty).llm, input)).urgency, 'low');
  }
  const twice = fakeLlm(temporary(), { nonsense: 1 }, empty);
  await assert.rejects(analyseAnswer(twice.llm, input), AnalysisError);
  assert.equal(twice.requests.length, 2);
});

test('does not retry permanent errors, long waits or empty transcripts', async () => {
  for (const err of [new LlmError('401', { retryable: false }), new LlmError('429', { retryable: true, retryAfterMs: 60_000 })]) {
    const { llm, requests } = fakeLlm(err, empty);
    await assert.rejects(analyseAnswer(llm, input), AnalysisError);
    assert.equal(requests.length, 1);
  }
  const { llm, requests } = fakeLlm(empty);
  await assert.rejects(analyseAnswer(llm, { ...input, transcript: '  ' }), AnalysisError);
  assert.equal(requests.length, 0);
});

test('schema follows the strict-mode rules: closed objects, every field required', () => {
  let objects = 0;
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'object') {
      objects++;
      assert.equal(node.additionalProperties, false);
      assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort());
    }
    Object.values(node).forEach(visit);
  };
  visit(analysisJsonSchema);
  assert.equal(objects, 6);
});

// --- Groq adapter ------------------------------------------------------------

function groqReplying(status: number, body: unknown, headers = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const llm = createGroq({
    apiKey: 'test-key',
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
    }) as typeof fetch,
  });
  return { llm, calls };
}
const request = { name: 'n', system: 's', user: 'private words', schema: { type: 'object' } };
const reply = (content: string, finish_reason = 'stop') => ({ choices: [{ finish_reason, message: { content } }] });

test('groq: sends a strict schema and parses the reply', async () => {
  const { llm, calls } = groqReplying(200, reply('{"a":1}'));
  assert.deepEqual(await llm.completeJson(request), { a: 1 });
  const sent = JSON.parse(calls[0].init.body as string);
  assert.equal((calls[0].init.headers as any).Authorization, 'Bearer test-key');
  assert.deepEqual(sent.response_format, { type: 'json_schema', json_schema: { name: 'n', strict: true, schema: request.schema } });
});

test('groq: classifies errors and keeps private text out of messages', async () => {
  const cases: [number, unknown, boolean, object?][] = [
    [401, { error: { message: 'bad key test-key' } }, false],
    [400, { error: { failed_generation: 'private words' } }, false],
    [429, {}, true, { 'retry-after': '3' }],
    [503, 'private words', true],
    [200, 'not json', true],
    [200, reply('{"a":', 'length'), true],
  ];
  for (const [status, body, retryable, headers] of cases) {
    await assert.rejects(groqReplying(status, body, headers).llm.completeJson(request), (err: any) => {
      assert.ok(err instanceof LlmError);
      assert.equal(err.retryable, retryable, `${status}`);
      assert.doesNotMatch(err.message, /private|test-key/);
      if (status === 429) assert.equal(err.retryAfterMs, 3000);
      return true;
    });
  }
  const offline = createGroq({ apiKey: 'k', fetch: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(offline.completeJson(request), (err: any) => err.retryable);
});

// --- Saving --------------------------------------------------------------------

function setup() {
  const db = openDb(':memory:');
  db.exec(`
    INSERT INTO users VALUES ('asha', '+1', 'Asha', 1), ('mum', '+2', 'Mum', 1), ('dad', '+3', 'Dad', 1);
    INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at)
      VALUES ('r', 'asha', 'mum', 'Mother', 'Family', 1), ('other', 'asha', 'dad', 'Father', 'Family', 1);
    INSERT INTO conversations (id, relationship_id, language, started_at, last_interaction_at)
      VALUES ('c', 'r', 'hi', 1, 1), ('co', 'other', 'hi', 1, 1);
  `);
  let seq = 0;
  const answer = (id: string, conversation = 'c') => {
    db.prepare(`INSERT INTO messages (id, conversation_id, seq, role, text, analysis_status, created_at)
      VALUES (?, ?, ?, 'family_member', 'original words', 'pending', 1)`).run(id, conversation, ++seq);
    return id;
  };
  const save = (messageId: string, ...facts: object[]) =>
    saveAnalysis(db, messageId, { ...empty, facts: facts.map((f) => fact(f)) } as any);
  const rows = () => db.prepare('SELECT * FROM extracted_facts ORDER BY rowid').all() as any[];
  return { db, answer, save, rows };
}

test('stores facts apart from the transcript, once, as unconfirmed', () => {
  const { db, answer, save, rows } = setup();
  const m = answer('m1');
  save(m, {});
  save(m, {});
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].message_id, 'm1');
  assert.equal(rows()[0].confirmed_at, null);
  const message = db.prepare('SELECT * FROM messages').get() as any;
  assert.deepEqual([message.text, message.analysis_status], ['original words', 'done']);
});

test('an update replaces the old fact without deleting it; a repeat adds nothing', () => {
  const { db, answer, save, rows } = setup();
  save(answer('m1'), { fact: 'Has a fever' });
  const [old] = rows();
  save(answer('m2'), { fact: 'Fever is gone', relation: 'updates', known_fact: old.id });
  save(answer('m3'), { fact: 'Fever is gone', relation: 'repeats', known_fact: rows()[1].id });
  assert.deepEqual(rows().map((f) => [f.fact, f.status, f.superseded_by]),
    [['Has a fever', 'superseded', rows()[1].id], ['Fever is gone', 'current', null]]);
  assert.deepEqual(knownFacts(db, 'r').map((f) => f.fact), ['Fever is gone']);
});

test('a contradiction keeps both facts and flags them', () => {
  const { db, answer, save, rows } = setup();
  save(answer('m1'), { fact: 'Dislikes paneer' });
  save(answer('m2'), { fact: 'Loves paneer', relation: 'contradicts', known_fact: rows()[0].id });
  assert.deepEqual(knownFacts(db, 'r').map((f) => f.status), ['conflicting', 'conflicting']);
});

test('cannot change another relationship\'s facts', () => {
  const { db, answer, save, rows } = setup();
  save(answer('m1'), {});
  save(answer('m2', 'co'), { relation: 'updates', known_fact: rows()[0].id });
  assert.equal(knownFacts(db, 'r')[0].status, 'current');
});

test('a failed analysis keeps the transcript and can succeed later', () => {
  const { db, answer, save, rows } = setup();
  const m = answer('m1');
  markAnalysisFailed(db, m);
  assert.equal((db.prepare('SELECT analysis_status s FROM messages').get() as any).s, 'failed');
  save(m, {});
  markAnalysisFailed(db, m); // too late to undo a success
  assert.equal((db.prepare('SELECT analysis_status s FROM messages').get() as any).s, 'done');
  assert.equal(rows().length, 1);
});

test('an event the LLM did not also list as a fact becomes one, so the user sees it', async () => {
  const transcript = 'Aaj hospital gaya tha. Doctor ne Sunday ko phir bulaya hai';
  const event = { description: 'Doctor appointment', date: '2026-12-27', quote: 'Doctor ne Sunday ko phir bulaya hai' };
  const visit = fact({ fact: 'Went to hospital', topic: 'health', quote: 'Aaj hospital gaya tha' });
  const facts = async (list: object[]) => {
    const { llm } = fakeLlm({ ...empty, facts: list, events: [event, { ...event, quote: 'never said' }] });
    return (await analyseAnswer(llm, { ...input, transcript })).facts.map((f) => `${f.subject}: ${f.fact}`);
  };
  assert.deepEqual(await facts([visit]), ['mother: Went to hospital', 'mother: Doctor appointment (27 December)']);
  const listed = fact({ fact: 'Sees the doctor on 27 December', topic: 'health', quote: 'Sunday ko phir bulaya hai' });
  assert.deepEqual(await facts([visit, listed]), ['mother: Went to hospital', 'mother: Sees the doctor on 27 December']);
});
