import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConversationManager } from '../src/conversation/conversation-manager.ts';
import { syncQuestions } from '../src/conversation/question-bank.ts';
import { NOTICE_VERSION } from '../src/conversation/sharing-notice.ts';
import { openDb } from '../src/db.ts';
import type { Llm } from '../src/llm/llm.ts';
import { play, problems, samples, TODAY } from '../samples/conversations.ts';

const EMPTY = {
  topics: [], facts: [], people_mentioned: [], sentiment: 'neutral', health: [], events: [], concerns: [],
  signals: [], assistance_needed: 'not_applicable', urgency: 'low', followup_topics: [],
};
/** Gives the scripted analyses in order, and picks the first question offered. */
const scripted = (analyses: object[]): Llm => {
  const queue = [...analyses];
  return {
    completeJson: async ({ name }) =>
      (name === 'answer_analysis' ? { ...EMPTY, ...queue.shift() } : { choice: 'c1', question: null }),
  };
};

for (const sample of samples) {
  test(`sample: ${sample.name}`, async () => {
    const result = await play(sample, scripted(sample.turns.map((t) => t.analysis)));
    assert.deepEqual(problems(sample, result), []);

    const end = await result.finish();
    assert.ok(end.ended, 'reaches a goodbye');
    assert.equal(end.level, sample.expect.level, 'small talk afterwards does not change the level');
    assert.equal(new Set(end.questions).size, end.questions.length, 'no question twice');
    assert.equal(/112/.test(end.questions.at(-1)!), sample.expect.level === 'high');
  });
}

test('over two days: old news is replaced, and the user is told what is current', async () => {
  const db = openDb(':memory:');
  syncQuestions(db);
  db.exec(`
    INSERT INTO users VALUES ('asha', '+14155550101', 'Asha', 1), ('mum', '+14155550102', NULL, 1);
    INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES ('r', 'asha', 'mum', 'Mother', 'Family', 1);
  `);
  const clock = { now: TODAY };
  const fact = (text: string, quote: string, relation: string, known: string | null) =>
    ({ subject: 'mother', fact: text, topic: 'health', quote, relation, known_fact: known });
  const manager = createConversationManager({
    db, stt: null, tts: null, now: () => clock.now,
    llm: scripted([
      { facts: [fact('Has a fever', 'bukhar hai', 'new', null)], signals: [{ type: 'feeling_unwell', person: 'mother', quote: 'bukhar hai' }] },
      { facts: [fact('Fever is gone', 'bukhar utar gaya', 'updates', 'k1')] },
    ]),
  });
  const person = () => manager.circle('asha')[0];
  const chat = () => manager.chats('mum')[0];
  assert.deepEqual([person().phone, person().sharing, person().latestFact], ['+14155550102', false, null]);
  manager.acceptNotice('mum', 'r', NOTICE_VERSION);

  const first = manager.start('mum', 'r', 'hi-Latn');
  await manager.answer('mum', first.conversationId, { text: 'Mujhe bukhar hai', clientId: 'day-1' });
  assert.deepEqual(person().latestFact, { subject: 'mother', fact: 'Has a fever' });
  assert.equal(chat().finishedToday, false, 'still open');
  db.exec(`UPDATE conversations SET status = 'ended'`);
  assert.equal(chat().finishedToday, true);

  clock.now += 24 * 60 * 60 * 1000;
  assert.equal(chat().finishedToday, false);
  const second = manager.start('mum', 'r', 'hi-Latn');
  assert.notEqual(second.message!.text, first.message!.text, 'a different opening question');
  await manager.answer('mum', second.conversationId, { text: 'Bukhar utar gaya', clientId: 'day-2' });
  assert.deepEqual(manager.updates('asha', 'r').facts.map((f) => f.fact), ['Fever is gone']);
  manager.stopSharing('mum', 'r');
  assert.equal(person().latestFact, null);
});
