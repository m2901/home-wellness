import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { createConversationManager } from '../src/conversation/conversation-manager.ts';
import { pendingNudges, resolveNudge } from '../src/conversation/nudges.ts';
import { syncQuestions } from '../src/conversation/question-bank.ts';
import { NOTICE_VERSION } from '../src/conversation/sharing-notice.ts';
import { openDb } from '../src/db.ts';
import { LlmError, type Llm } from '../src/llm/llm.ts';
import { VoiceError } from '../src/voice/voice.ts';

const HOUR = 60 * 60 * 1000;
const EMPTY = {
  topics: [], facts: [], people_mentioned: [], sentiment: 'neutral', health: [], events: [], concerns: [],
  signals: [], assistance_needed: 'not_applicable', urgency: 'low', followup_topics: [],
};
const down = () => new LlmError('down', { retryable: false });

function setup() {
  const db = openDb(':memory:');
  syncQuestions(db);
  db.exec(`
    INSERT INTO users VALUES ('asha', '+1', 'Asha', 1), ('ravi', '+2', 'Ravi', 1), ('tara', '+3', 'Tara', 1), ('mum', '+4', 'Mum', 1);
    INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES
      ('asha-mum', 'asha', 'mum', 'Mother', 'Family', 1), ('ravi-mum', 'ravi', 'mum', 'Mother', 'Family', 2), ('tara-mum', 'tara', 'mum', 'Mother', 'Family', 3);
  `);
  const clock = { now: Date.parse('2026-12-25T04:00:00Z') }; // 09:30 in India
  // Analyses come from the queue (an Error is thrown); question choices fall back to code.
  const queue: any[] = [];
  let analysed = 0;
  let gate: Promise<void> | undefined;
  const llm: Llm = {
    async completeJson({ name }) {
      if (name !== 'answer_analysis') throw down();
      analysed++;
      await gate;
      const reply = queue.shift() ?? {};
      if (reply instanceof Error) throw reply;
      return { ...EMPTY, ...reply };
    },
  };
  const voice = { heard: 'palak banaya' as string | Error, spoken: [] as string[] };
  const manager = createConversationManager({
    db, llm, now: () => clock.now,
    stt: { transcribe: async () => { if (voice.heard instanceof Error) throw voice.heard; return voice.heard; } },
    tts: { speak: async (text) => { voice.spoken.push(text); return { data: new Uint8Array([1]), mimeType: 'audio/mpeg' }; } },
  });
  const begin = (relationship = 'asha-mum') => {
    manager.acceptNotice('mum', relationship, NOTICE_VERSION);
    return manager.start('mum', relationship, 'hi-Latn');
  };
  let n = 0;
  const say = (conversationId: string, text: string, analysis?: object | Error, clientId = `client-${++n}`) => {
    if (analysis) queue.push(analysis);
    return manager.answer('mum', conversationId, { text, clientId });
  };
  return {
    db, manager, clock, voice, begin, say, queue,
    analysed: () => analysed,
    hold: () => { let open!: () => void; gate = new Promise((r) => { open = () => { gate = undefined; r(); }; }); return open; },
  };
}
const rejects = (status: number, action: () => unknown) =>
  assert.rejects(async () => action(), (err: any) => (assert.equal(err.status, status, err.message), true));
const signal = (type: string, quote: string) => ({ type, person: 'mother', quote });

test('no chat before the notice is accepted, and an old version does not count', async () => {
  const { manager, db } = setup();
  const notice = manager.notice('mum', 'asha-mum', 'hi');
  assert.equal(notice.accepted, false);
  const all = notice.points.join(' ');
  for (const word of ['Asha', 'सेहत', 'Groq', 'Sarvam', '112']) assert.ok(all.includes(word), word);
  await rejects(403, () => manager.start('mum', 'asha-mum', 'hi'));
  await rejects(409, () => manager.acceptNotice('mum', 'asha-mum', 0));
  manager.acceptNotice('mum', 'asha-mum', notice.version);
  assert.equal(manager.start('mum', 'asha-mum', 'hi').message?.text, 'आज क्या बनाया आपने?');
  await rejects(403, () => manager.start('mum', 'ravi-mum', 'hi')); // agreed for Asha only
  db.exec('UPDATE relationships SET sharing_notice_version = 0');
  await rejects(403, () => manager.start('mum', 'asha-mum', 'hi'));
});

test('a full chat: answers are saved, questions follow, then a goodbye', async () => {
  const { manager, begin, say } = setup();
  const chat = begin();
  const first = await say(chat.conversationId, 'Paneer banaya, papa ko pasand hai', {
    topics: ['food', 'father'], people_mentioned: ['father'], followup_topics: ['father'],
    facts: [{ subject: 'father', fact: 'Likes paneer', topic: 'food', quote: 'papa ko pasand hai', relation: 'new', known_fact: null }],
  });
  assert.equal(first.message?.text, 'Papa ko pasand aaya?');
  let view = first;
  for (let i = 0; view.status === 'active'; i++) {
    assert.ok(i < 8, 'ends');
    view = await say(chat.conversationId, 'Haan');
  }
  assert.equal(view.message?.text, 'Aapse baat karke achha laga. Apna khayal rakhiye.');
  await rejects(409, () => say(chat.conversationId, 'Aur haan'));
  const updates = manager.updates('asha', 'asha-mum');
  assert.deepEqual(updates.facts.map((f) => f.fact), ['Likes paneer']);
  assert.doesNotMatch(JSON.stringify(updates), /papa ko pasand hai|banaya/, 'no transcript or quote reaches the user');
});

test('resumes an open chat, but not after a day', () => {
  const { manager, begin, clock } = setup();
  const chat = begin();
  clock.now += 5 * HOUR;
  const again = manager.start('mum', 'asha-mum', 'hi-Latn');
  assert.deepEqual([again.resumed, again.conversationId, again.message?.id], [true, chat.conversationId, chat.message?.id]);
  clock.now += 25 * HOUR;
  const fresh = manager.start('mum', 'asha-mum', 'hi-Latn');
  assert.equal(fresh.resumed, false);
  assert.notEqual(fresh.conversationId, chat.conversationId);
});

test('daily limits: one per relative, two in all, reset at midnight in India', async () => {
  const { manager, db, begin, clock } = setup();
  const end = () => db.exec(`UPDATE conversations SET status = 'ended'`);
  begin('asha-mum');
  end();
  await rejects(429, () => begin('asha-mum'));
  begin('ravi-mum');
  end();
  await rejects(429, () => begin('tara-mum'));
  clock.now = Date.parse('2026-12-25T18:29:00Z'); // 23:59 in India
  await rejects(429, () => begin('tara-mum'));
  clock.now += 60_000;
  assert.equal(manager.start('mum', 'tara-mum', 'hi').resumed, false);
});

test('sending the same answer twice processes it once', async () => {
  const { manager, begin, say, analysed } = setup();
  const { conversationId } = begin();
  const a = await say(conversationId, 'Palak', {}, 'same-client');
  const b = await say(conversationId, 'Palak', {}, 'same-client');
  assert.deepEqual(a, b);
  assert.equal(analysed(), 1);
  assert.equal(manager.messages('mum', conversationId).length, 3);
});

test('refuses a second answer while the first is being processed', async () => {
  const { begin, say, hold } = setup();
  const { conversationId } = begin();
  const release = hold();
  const first = say(conversationId, 'Palak');
  await rejects(409, () => say(conversationId, 'Aur roti'));
  release();
  assert.equal((await first).needsRetry, false);
});

test('when the LLM fails the answer is kept and can be retried', async () => {
  const { manager, begin, say } = setup();
  const { conversationId } = begin();
  const failed = await say(conversationId, 'Palak banaya', down());
  assert.deepEqual([failed.needsRetry, failed.status, failed.message], [true, 'active', null]);
  assert.equal(manager.messages('mum', conversationId).at(-1)?.text, 'Palak banaya');
  await rejects(409, () => say(conversationId, 'Something else'));
  const retried = await manager.retry('mum', conversationId);
  assert.equal(retried.needsRetry, false);
  assert.ok(retried.message);
});

test('an emergency is acted on even when the LLM is down', async () => {
  const { db, begin, say } = setup();
  const { conversationId } = begin();
  let view = await say(conversationId, 'Seene mein dard hai, saans nahi aa rahi', down());
  assert.equal(view.message?.text, 'Abhi kisi madad ki zaroorat hai?');
  assert.equal(pendingNudges(db, 'asha')[0].seriousness, 'high');
  assert.deepEqual(pendingNudges(db, 'ravi'), []);
  while (view.status === 'active') view = await say(conversationId, 'pata nahi', down());
  assert.match(view.message!.text, /112/);
});

test('silence after being asked about help is reported once', async () => {
  const { db, manager, begin, say, clock } = setup();
  const { conversationId } = begin();
  await say(conversationId, 'Film mein accident dekha');
  assert.deepEqual(pendingNudges(db, 'asha'), []);
  clock.now += 9 * 60_000;
  assert.equal(manager.checkSilence(), 0);
  clock.now += 2 * 60_000;
  assert.equal(manager.checkSilence(), 1);
  assert.equal(manager.checkSilence(), 0);
  const [nudge, ...rest] = pendingNudges(db, 'asha');
  assert.equal(rest.length, 0);
  assert.equal(nudge.reason, 'Your mother stopped replying when asked if they need help.');
});

test('silence adds to an open suggestion, and stays quiet if the user already called', async () => {
  for (const called of [false, true]) {
    const { db, manager, begin, say, clock } = setup();
    const { conversationId } = begin();
    await say(conversationId, 'bahut tez dard', { signals: [signal('severe_symptom', 'bahut tez dard')] });
    if (called) resolveNudge(db, 'asha', pendingNudges(db, 'asha')[0].id, 'done');
    clock.now += HOUR;
    manager.checkSilence();
    assert.deepEqual(pendingNudges(db, 'asha').map((n) => n.reason),
      called ? [] : ['Your mother mentioned a serious symptom. They stopped replying when asked if they need help.']);
  }
});

test('an unanswered casual question is not reported', () => {
  const { manager, begin, clock } = setup();
  begin();
  clock.now += 5 * HOUR;
  assert.equal(manager.checkSilence(), 0);
});

test('voice: transcribes, answers, and speaks only delivered messages', async () => {
  const { manager, begin, voice } = setup();
  const chat = begin();
  const audio = { data: new Uint8Array([1]), mimeType: 'audio/webm' };
  const send = (clientId: string) => manager.answerByVoice('mum', chat.conversationId, { audio, clientId });
  await manager.speak('mum', chat.conversationId, chat.message!.id);
  assert.deepEqual(voice.spoken, ['आज क्या बनाया आपने?']); // Hindi wording, though the chat is Hinglish
  voice.heard = '';
  await rejects(422, () => send('voice-1'));
  voice.heard = new VoiceError('busy', true);
  await rejects(503, () => send('voice-1'));
  assert.equal(manager.messages('mum', chat.conversationId).length, 1, 'failed recordings leave no trace');
  voice.heard = 'palak banaya';
  assert.equal((await send('voice-1')).transcript, 'palak banaya');
  const mine = manager.messages('mum', chat.conversationId)[1];
  await rejects(404, () => manager.speak('mum', chat.conversationId, mine.id));
});

test('stopping ends the chat and hides everything from the user, even mid-answer', async () => {
  const { manager, begin, say, hold } = setup();
  const { conversationId } = begin();
  const release = hold();
  const pending = say(conversationId, 'Palak');
  manager.stopSharing('mum', 'asha-mum');
  release();
  assert.equal((await pending).status, 'ended');
  assert.deepEqual(manager.updates('asha', 'asha-mum'), { sharing: false, facts: [], chats: [] });
  assert.equal(manager.messages('mum', conversationId).length, 2, 'no question after stopping');
});

test('nobody else can read, answer or listen', async () => {
  const { manager, begin } = setup();
  const chat = begin();
  for (const other of ['asha', 'ravi']) {
    await rejects(404, () => manager.view(other, chat.conversationId));
    await rejects(404, () => manager.messages(other, chat.conversationId));
    await rejects(404, () => manager.answer(other, chat.conversationId, { text: 'x', clientId: 'c' }));
    await rejects(404, () => manager.speak(other, chat.conversationId, chat.message!.id));
    await rejects(404, () => manager.start(other, 'asha-mum', 'hi'));
    await rejects(404, () => manager.stopSharing(other, 'asha-mum'));
  }
  await rejects(404, () => manager.updates('ravi', 'asha-mum'));
  await rejects(404, () => manager.updates('mum', 'asha-mum'));
});

test('the API, from invitation to call suggestion', async () => {
  const db = openDb(':memory:');
  syncQuestions(db);
  const llm: Llm = {
    completeJson: async ({ name }) => {
      if (name !== 'answer_analysis') throw down();
      return { ...EMPTY, signals: [signal('feeling_unwell', 'bukhaar')] };
    },
  };
  const conversations = createConversationManager({ db, llm, tts: null, stt: { transcribe: async () => 'mujhe bukhaar hai' } });
  const app = createApp({ db, sendSms: async () => {}, exposeCodes: true, conversations });
  const call = async (method: string, path: string, token = '', json?: unknown) => {
    const audio = json instanceof Uint8Array;
    const res = await app.request(path, {
      method,
      headers: { 'Content-Type': audio ? 'audio/webm' : 'application/json', Authorization: `Bearer ${token}` },
      body: json === undefined ? undefined : audio ? (json as BodyInit) : JSON.stringify(json),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const login = async (phone: string, name: string) => {
    const { devCode } = (await call('POST', '/auth/code', '', { phone })).body;
    const { token } = (await call('POST', '/auth/verify', '', { phone, code: devCode })).body;
    await call('PATCH', '/me', token, { name });
    return token as string;
  };
  const asha = await login('+14155550101', 'Asha');
  const mum = await login('+14155550102', 'Mum');
  const { home } = (await call('POST', '/homes', asha, { name: 'Home' })).body;
  const { member } = (await call('POST', `/homes/${home.id}/members`, asha,
    { name: 'Mum', phone: '+14155550102', relationship: 'Mother', category: 'Family' })).body;
  await call('POST', `/invitations/${member.id}/respond`, mum, { accept: true });

  const [chat] = (await call('GET', '/chats', mum)).body.chats;
  assert.deepEqual([chat.userName, chat.noticeAccepted], ['Asha', false]);
  const path = `/chats/${chat.relationshipId}`;
  assert.equal((await call('POST', `${path}/start`, mum, { language: 'hi' })).status, 403);
  const { version } = (await call('GET', `${path}/notice?language=hi`, mum)).body;
  assert.equal((await call('POST', `${path}/notice`, mum, { version })).status, 200);
  assert.equal((await call('POST', `${path}/start`, mum, { language: 'fr' })).status, 400);
  const { conversationId } = (await call('POST', `${path}/start`, mum, { language: 'hi' })).body;

  const conversation = `/conversations/${conversationId}`;
  assert.equal((await call('POST', `${conversation}/answers`, mum, { text: 'x' })).status, 400);
  assert.equal((await call('POST', `${conversation}/voice-answers`, mum, new Uint8Array([1]))).status, 400);
  const reply = await call('POST', `${conversation}/voice-answers?clientId=abcdefgh`, mum, new Uint8Array([1]));
  assert.deepEqual([reply.body.transcript, reply.body.message.text], ['mujhe bukhaar hai', 'अब तबीयत कैसी है?']);
  assert.equal((await call('GET', conversation, mum)).body.messages.length, 3);
  assert.equal((await call('GET', conversation, asha)).status, 404);
  assert.equal((await call('GET', conversation)).status, 401);

  assert.equal((await call('GET', '/circle', asha)).body.people[0].sharing, true);
  assert.equal((await call('GET', path.replace('chats', 'circle'), asha)).body.chats[0].seriousness, 'medium');
  const [suggestion] = (await call('GET', '/call-suggestions', asha)).body.suggestions;
  assert.equal(suggestion.reason, 'Your mother mentioned feeling unwell.');
  assert.deepEqual([suggestion.name, suggestion.phone], ['Mum', '+14155550102']); // for the Call button
  assert.equal((await call('POST', `/call-suggestions/${suggestion.id}`, mum, { status: 'done' })).status, 404);
  assert.equal((await call('POST', `/call-suggestions/${suggestion.id}`, asha, { status: 'done' })).status, 200);
  assert.equal((await call('DELETE', `${path}/notice`, mum)).status, 200);
  assert.equal((await call('GET', '/circle', asha)).body.people[0].sharing, false);
});
