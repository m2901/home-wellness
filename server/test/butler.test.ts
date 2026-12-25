import assert from 'node:assert/strict';
import { test } from 'node:test';
import { factsFrom, simpleBrain, sarvamBrain } from '../butler/brain.ts';
import { dueDay, nextRepeat, nextYearly } from '../butler/dates.ts';
import { retrieve } from '../butler/memory.ts';
import { followUps } from '../butler/topics.ts';
import { draftTrack } from '../butler/tracks.ts';
import { createWorld, type World } from '../butler/world.ts';
import { LlmError } from '../src/llm/llm.ts';
import { createSarvamLlm } from '../src/llm/sarvam.ts';

const TODAY = '2026-12-25'; // a Friday
const DAD_SAYS = 'aj doc k pass gaya tha, blood test kiya kal report aaegi';

const start = (brain = simpleBrain) => createWorld({ today: TODAY, brain: () => brain });
const filled = (brain = simpleBrain) => { const w = start(brain); w.fillIn(); return w; };
/** The newest unanswered card. */
const card = (w: World, who: string) => w.view(who).feed.findLast((i) => i.choices && !i.picked);
const pick = async (w: World, who: string, choice: string, input = {}) => {
  const c = card(w, who);
  assert.ok(c, `${who} has no open card`);
  await w.act(who, c.id, choice, input);
};
const texts = (w: World, who: string) => w.view(who).feed.map((i) => [i.text, ...(i.lines ?? [])].join(' | ')).join('\n');

test('dates: "kal" is tomorrow only with a future verb', () => {
  assert.equal(dueDay('kal report aaegi', TODAY), '2026-12-26');
  assert.equal(dueDay('कल रिपोर्ट आएगी', TODAY), '2026-12-26');
  assert.equal(dueDay('kal bazaar gaya tha', TODAY), null);
  assert.equal(dueDay('doctor ne ravivar ko phir bulaya hai', TODAY), '2026-12-27');
  assert.equal(dueDay('doctor ne ravivar ko phir bulaya hai', '2026-12-27'), '2027-01-03');
  assert.equal(dueDay('exam 5 jan ko hoga', TODAY), '2027-01-05');
  assert.equal(nextYearly('1996-02-29', '2027-02-01'), '2027-02-28');
});

test('facts: the answer from the brief gives a visit, a test and a dated report', () => {
  const facts = factsFrom(DAD_SAYS, 'day', TODAY);
  assert.deepEqual(facts.map((f) => f.en), ['Went to the doctor', 'Had a blood test', 'Blood test report due on 26 December']);
  assert.equal(facts[2].due?.what, 'blood test report');
});

test('follow-ups stay on the subject, skip what is known, and stop', () => {
  assert.deepEqual(followUps([DAD_SAYS], ['day']).map((q) => q.id), ['doctor.why', 'doctor.said', 'doctor.medicine']);
  assert.deepEqual(followUps([DAD_SAYS, 'doctor ne kaha bukhar hai'], ['day']).map((q) => q.id), ['doctor.medicine']);
  assert.deepEqual(followUps([DAD_SAYS, 'bas, aur kuch nahi'], ['day']), []);
  assert.deepEqual(followUps(['din achha tha'], ['day']), []);
});

test('retrieval crosses languages and never crosses owners', () => {
  const doc = (id: string, owner: string, text: string) => ({ id, owner, about: 'suresh', text, source: text, day: TODAY });
  const docs = [doc('1', 'medha', 'दवाई शुरू की है'), doc('2', 'medha', 'Plaster of the roof is going on'), doc('3', 'priya', 'medicine list')];
  assert.deepEqual(retrieve(docs, { owner: 'medha', text: 'did he get medicine?' }).map((h) => h.id), ['1']);
  assert.deepEqual(retrieve(docs, { owner: 'medha', text: 'construction kaisa chal raha hai' }).map((h) => h.id), ['2']);
  assert.deepEqual(retrieve(docs, { owner: 'medha', text: 'cricket' }), []);
});

test('onboarding by hand: login, home, invitations, dates', async () => {
  const w = start();
  assert.throws(() => w.login('98000 00001', '000000', 'Medha'), /code/);
  w.login('98000 00001', '123456', 'Medha');
  const home = w.createHome('medha', 'Sharmas');
  w.invite('medha', home, 'suresh', 'Father');
  w.invite('medha', home, 'anil', 'Uncle');
  assert.throws(() => w.invite('medha', home, 'suresh', 'Father'), /already/);
  assert.throws(() => w.contact('medha', 'suresh'), /joined/);
  w.respond('suresh', home, true);
  w.respond('anil', home, false);
  assert.match(texts(w, 'medha'), /Your father has joined Sharmas/);
  await pick(w, 'medha', 'later');
  assert.match(card(w, 'suresh')!.text, /Aapki birthday aur anniversary/);
  await assert.rejects(pick(w, 'suresh', 'save', { birthday: '2999-01-01' }), /birthday/);
  await pick(w, 'suresh', 'save', { birthday: '1958-03-14', anniversary: '' });
  assert.equal(w.view('medha').me.birthday, null);
  assert.equal(w.view('suresh').me.birthday, '1958-03-14');
  assert.match(card(w, 'medha')!.text, /Should I talk to your father and ask about his day/);
});

test('the whole story from the brief', async () => {
  const w = filled();
  assert.match(card(w, 'medha')!.text, /Today, 25 December, is your uncle Anil’s birthday/);
  assert.match(card(w, 'suresh')!.text, /Aaj, 25 December, Anil ki birthday/, 'the whole home is reminded');
  await pick(w, 'suresh', 'later');
  await pick(w, 'medha', 'voice', { text: 'Happy birthday chacha!' });
  assert.ok(w.view('anil').feed.some((i) => i.from === 'medha' && i.kind === 'voice'));
  await pick(w, 'anil', 'message', { text: 'Dhanyavaad beta' });
  assert.match(texts(w, 'medha'), /Dhanyavaad beta/);

  assert.match(card(w, 'medha')!.text, /talk to your father/);
  await pick(w, 'medha', 'yes');
  assert.match(card(w, 'suresh')!.text, /^Medha /);
  assert.deepEqual(card(w, 'suresh')!.choices!.map((c) => c.id), ['call', 'voice', 'message', 'later']);
  await pick(w, 'suresh', 'voice', { text: DAD_SAYS });
  assert.ok(w.view('medha').feed.some((i) => i.from === 'suresh' && i.kind === 'voice' && i.text === DAD_SAYS));
  assert.match(card(w, 'suresh')!.text, /wajah/);
  await pick(w, 'suresh', 'voice', { text: 'thodi kamzori thi' });
  assert.match(card(w, 'suresh')!.text, /Doctor ne kya kaha/);
  await pick(w, 'suresh', 'voice', { text: 'aaram karne ko kaha, bas' });

  assert.equal(card(w, 'suresh'), undefined);
  for (const who of ['medha', 'suresh']) assert.equal(w.view(who).feed.filter((i) => i.kind === 'summary').length, 1);
  const topics = card(w, 'medha')!;
  assert.match(topics.text, /something else/);
  assert.ok(topics.choices!.some((c) => c.id === 'food'));
  await pick(w, 'medha', 'food');
  assert.match(card(w, 'medha')!.text, /call your father, or send a voice message about food/);
  await pick(w, 'medha', 'later');

  w.addTrack('medha', { who: 'suresh', name: 'construction of my home', date: TODAY, repeat: 'alternate' });
  assert.match(card(w, 'medha')!.text, /about construction of my home/);
  await pick(w, 'medha', 'butler');
  await pick(w, 'suresh', 'message', { text: 'Plaster chal raha hai, bas' });
  await pick(w, 'medha', 'later');

  await w.chat('medha', 'Papa ki report kab aayegi?');
  const answer = w.view('medha').feed.at(-1)!;
  assert.match(answer.text, /26 December/);
  assert.ok(answer.sources!.some((s) => s.source === DAD_SAYS));

  w.nextDay();
  const reminder = card(w, 'medha')!;
  assert.match(reminder.text, /Your father’s blood test report is due today, 26 December/);
  assert.deepEqual(reminder.choices!.map((c) => c.id), ['call', 'voice', 'message', 'butler', 'later']);
  assert.match(texts(w, 'suresh'), /aaj, 26 December: blood test report/);
  await pick(w, 'medha', 'butler');
  assert.match(card(w, 'suresh')!.text, /Report aa gayi/);
  await pick(w, 'suresh', 'voice', { text: 'Report aa gayi, sab normal hai' });
  assert.match(texts(w, 'medha'), /report is normal/);

  w.nextDay();
  assert.match(texts(w, 'medha').split('\n').at(-1)!, /construction of my home/);
  // Nobody else learned any of it.
  for (const who of ['priya', 'seema', 'anil', 'meena']) assert.doesNotMatch(texts(w, who) + JSON.stringify(w.view(who).memories), /blood|doctor/i);
});

test('danger words stop the questions and ask for a call', async () => {
  const w = filled();
  await pick(w, 'suresh', 'later');
  await pick(w, 'medha', 'later');
  await pick(w, 'medha', 'yes');
  await pick(w, 'suresh', 'voice', { text: 'seene mein bahut dard ho raha hai' });
  assert.equal(card(w, 'suresh'), undefined);
  assert.match(texts(w, 'suresh'), /112/);
  assert.match(card(w, 'medha')!.text, /call your father now/);
  assert.equal(w.view('medha').call, null, 'a call is never placed by itself');
});

test('cards: once only, own cards only, and never empty', async () => {
  const w = filled();
  const c = card(w, 'medha')!;
  await assert.rejects(w.act('priya', c.id, 'later'), /no longer/);
  await assert.rejects(w.act('medha', c.id, 'voice', { text: '  ' }), /first/);
  await assert.rejects(w.act('medha', c.id, 'hack'), /choices/);
  await w.act('medha', c.id, 'later');
  await assert.rejects(w.act('medha', c.id, 'later'), /already/);
});

test('calls ring, and the butler remembers what was said', async () => {
  const w = filled();
  await pick(w, 'medha', 'call');
  assert.deepEqual(w.view('anil').call, { state: 'ringing', mine: false, name: 'Medha' });
  w.call('anil', 'accept');
  w.call('medha', 'end');
  assert.equal(w.view('anil').call, null);
  await pick(w, 'medha', 'note', { text: 'Kal doctor ke paas jaana hai' });
  assert.equal(w.view('medha').memories[0].due, '2026-12-26');
});

test('reminders by chat', async () => {
  const w = filled();
  await w.chat('medha', 'Remind me tomorrow to call the bank');
  assert.match(w.view('medha').feed.at(-1)!.text, /26 December: call the bank/);
  w.nextDay();
  assert.match(card(w, 'medha')!.text, /call the bank/);
});

test('smart brain: health questions come from code, dates survive, failures fall back', async () => {
  const turns = [{ question: 'Aaj ka din kaisa raha?', answer: DAD_SAYS }];
  const input = { topic: 'day', about: 'their day', today: TODAY, turns, asked: ['day'], known: [] };
  let calls = 0, failed = 0;
  const brain = (completeJson: () => Promise<unknown>) => sarvamBrain({ llm: { completeJson }, talk: { completeJson }, yesNo: async () => 0, embed: async () => [], onCall: () => calls++, onFail: () => failed++ });
  const reply = { reading: '', facts: [], topic_ended: false, choice: 'invented', own_question: 'Cancer toh nahi?', own_question_devanagari: 'x' };
  const smart = brain(async () => reply);
  const result = await smart.analyse(input);
  assert.equal(result.next?.id, 'doctor.why');
  assert.ok(result.facts.some((f) => f.due?.day === '2026-12-26'));
  const vague = { ...reply, facts: [{ english: 'Tiles will be laid tomorrow', hinglish: 'Kal tiles lagengi', due_date: '2026-12-26', due_what: 'tiles', to_do: false }] };
  const dated = await brain(async () => vague).analyse(input);
  assert.equal(dated.facts[0].en, 'Tiles: 26 December');
  const broken = brain(async () => { throw new LlmError('down', { retryable: true }); });
  assert.deepEqual(await broken.analyse(input), await simpleBrain.analyse(input));
  assert.deepEqual([calls, failed], [3, 1]);
});

test('tracks: a voice note becomes a dated reminder', () => {
  const papa = /papa|पापा/;
  const read = (text: string, who: RegExp | null = null) => { const d = draftTrack(text, TODAY, who); return [d.name, d.date, d.repeat]; };
  assert.deepEqual(read('Papa se roz ghar ke construction ke baare mein poochna', papa), ['ghar ke construction', TODAY, 'daily']);
  assert.deepEqual(read('पापा से हर रविवार दवाई के बारे में पूछना', papa), ['दवाई', '2026-12-27', 'weekly']);
  assert.deepEqual(read('5 जनवरी को बिजली का बिल भरना याद दिलाना'), ['बिजली का बिल भरना', '2027-01-05', 'once']);
  assert.deepEqual(read('Remind me on 5 January to pay the electricity bill'), ['pay the electricity bill', '2027-01-05', 'once']);
  assert.deepEqual(read('Ask papa every day about construction of my home', papa), ['construction of my home', TODAY, 'daily']);
  assert.equal(nextRepeat('2027-01-31', 'monthly', '2027-01-31'), '2027-02-28');
  assert.equal(nextRepeat('2027-01-31', 'monthly', '2027-02-28'), '2027-03-31');
});

test('tracks: dates are required, can be moved, and fire on the day', async () => {
  const w = filled();
  const bill = { name: 'pay the bill', repeat: 'once' };
  assert.throws(() => w.addTrack('medha', { ...bill, date: '' }), /date/);
  assert.throws(() => w.addTrack('medha', { ...bill, date: '2026-12-24' }), /passed/);
  w.addTrack('medha', { ...bill, date: '2026-12-30' });
  const track = w.view('medha').upcoming.find((u) => u.text === 'Pay the bill')!;
  assert.equal(track.date, '2026-12-30');
  assert.throws(() => w.moveReminder('priya', track.id, '2026-12-26'), /no longer/);
  w.moveReminder('medha', track.id, '2026-12-26');
  w.nextDay();
  assert.match(card(w, 'medha')!.text, /today, 26 December: pay the bill/);
  await pick(w, 'medha', 'later');
  assert.ok(!w.view('medha').upcoming.some((u) => u.id === track.id));
});

test('sarvam: embeddings rank notes, stay with their owner, and are asked for once', async () => {
  const sent: string[][] = [];
  const vector = (t: string) => (/report/i.test(t) ? [1, 0] : [0, 1]);
  const down = async () => { throw new LlmError('down', { retryable: true }); };
  let up = true;
  const brain = sarvamBrain({ llm: { completeJson: down }, talk: { completeJson: down }, yesNo: async (t) => (/sunn/.test(t) ? 0.95 : 0.05), onCall() {}, onFail() {},
    embed: async (texts) => { if (!up) return down(); sent.push(texts); return texts.map(vector); } });
  const doc = (id: string, owner: string, text: string) => ({ id, owner, about: 'suresh', text, source: text, day: TODAY });
  const docs = [doc('1', 'medha', 'Plaster is done'), doc('2', 'medha', 'Report due'), doc('3', 'priya', 'Secret report')];
  const q = { owner: 'medha', text: 'report?' };
  assert.deepEqual((await brain.search(docs, q)).map((h) => h.id), ['2', '1']);
  assert.ok(!JSON.stringify(sent).includes('Secret'), 'other people’s notes are never sent');
  await brain.search(docs, q);
  assert.equal(sent.length, 1);
  up = false;
  assert.deepEqual((await brain.search(docs, { ...q, text: 'report kab?' })).map((h) => h.id), ['2'], 'falls back to words');
  assert.equal(await brain.isSerious('haath sunn ho gaya'), true);
});

test('sarvam: danger the word list misses still asks for a call', async () => {
  const w = filled({ ...simpleBrain, isSerious: async (t) => /sunn/.test(t) });
  await pick(w, 'suresh', 'later');
  await pick(w, 'medha', 'later');
  await pick(w, 'medha', 'yes');
  await pick(w, 'suresh', 'voice', { text: 'haath sunn ho gaya hai' });
  assert.match(card(w, 'medha')!.text, /call your father now/);
});

test('sarvam: notes that don’t hold the answer lead to an offer to ask', async () => {
  const w = filled({ ...simpleBrain, answer: async () => null });
  await w.chat('medha', 'Papa ka birthday gift kya hai?');
  assert.match(w.view('medha').feed.at(-1)!.text, /I don’t know that yet.*ask your father/);
});

test('sarvam: a reply that runs on is asked for once more, then given up', async () => {
  const replies = (...reasons: string[]) => {
    let n = 0;
    const send = async () => Response.json({ choices: [{ finish_reason: reasons[n++], message: { content: '{"ok":true}' } }] });
    return { llm: createSarvamLlm({ apiKey: 'k', fetch: send as typeof fetch }), count: () => n };
  };
  const request = { name: 'x', system: '', user: '', schema: {} };
  const once = replies('length', 'stop');
  assert.deepEqual(await once.llm.completeJson(request), { ok: true });
  const never = replies('length', 'length', 'stop');
  await assert.rejects(never.llm.completeJson(request), LlmError);
  assert.equal(never.count(), 2);
});

test('typing in the box at the bottom answers whoever is waiting', async () => {
  const w = filled();
  await pick(w, 'suresh', 'later');
  await pick(w, 'medha', 'later');
  await pick(w, 'medha', 'yes');
  assert.equal(w.view('suresh').replyTo, 'Medha');
  await w.chat('suresh', 'tabiyat not well, report kal aaegi');
  assert.match(texts(w, 'medha'), /tabiyat not well, report kal aaegi/);
  assert.match(card(w, 'suresh')!.text, /Kya takleef hai/, 'the chat goes on');
  await w.chat('suresh', 'thoda bukhar hai', 'recording-1');
  assert.ok(w.view('medha').feed.some((i) => i.kind === 'voice' && i.audio === 'recording-1'));
  await w.chat('suresh', 'Medha ka birthday kab hai?');
  assert.doesNotMatch(texts(w, 'medha'), /birthday kab hai/, 'a question is for the helper');
  await w.chat('suresh', 'bas aur kuch nahi');
  assert.ok(w.view('medha').memories.some((m) => m.text === 'Not feeling well'));

  w.nextDay();
  assert.match(card(w, 'medha')!.text, /report is due today/);
  await w.chat('medha', 'yes');
  assert.match(card(w, 'suresh')!.text, /Report aa gayi/);
});

test('“ask papa about the report” asks about the report, not the day', async () => {
  const w = filled();
  await pick(w, 'suresh', 'later');
  await pick(w, 'medha', 'later');
  await pick(w, 'medha', 'yes');
  await w.chat('suresh', 'report kal aaegi, bas');
  w.nextDay();
  for (const ask of ['ask papa about his report', 'papa se pooch lo']) {
    await w.chat('medha', ask);
    await pick(w, 'medha', 'butler');
    assert.match(card(w, 'suresh')!.text, /Report aa gayi/, ask);
    w.nextDay();
    w.whatsNext('medha');
    if (ask.startsWith('ask')) await w.chat('medha', 'ask papa about his report');
  }
});

test('the daily offer asks about the illness it mentions', async () => {
  const w = filled();
  await pick(w, 'suresh', 'later');
  await pick(w, 'medha', 'later');
  await pick(w, 'medha', 'yes');
  await w.chat('suresh', 'tabiyat theek nahi hai, bas');
  assert.ok(!w.view('medha').memories.some((m) => /all is well/.test(m.text)));
  w.nextDay();
  for (let i = 0; i < 5 && !/your father/.test(card(w, 'medha')!.text); i++) { await pick(w, 'medha', 'later'); w.whatsNext('medha'); }
  assert.match(card(w, 'medha')!.text, /Not feeling well\. Should I ask about his health today/);
  await pick(w, 'medha', 'yes');
  assert.match(card(w, 'suresh')!.text, /Ab tabiyat kaisi hai/);
});

test('Jadoo can send the wish, and late replies still arrive', async () => {
  const w = filled();
  await pick(w, 'medha', 'butler');
  const wish = card(w, 'anil')!;
  assert.match(wish.text, /Medha ki taraf se: Janamdin/);
  assert.equal(wish.kind, 'voice');
  w.nextDay();
  await w.chat('anil', 'Thank you Medha');
  assert.match(texts(w, 'medha'), /Thank you Medha/);
});

test('things to do: raised after the chat, by “what’s next”, and daily until done', async () => {
  const w = filled();
  await pick(w, 'suresh', 'later');
  await pick(w, 'medha', 'later');
  await pick(w, 'medha', 'yes');
  await w.chat('suresh', 'report aa gayi, operation ka bola hai, hospital dekhna padega');
  assert.match(card(w, 'suresh')!.text, /Operation kis cheez ka/, 'not “what did the doctor say” again');
  await w.chat('suresh', 'bas');
  const todo = card(w, 'medha')!;
  assert.match(todo.text, /Still to do for your father: .*hospital dekhna padega/);
  assert.match(todo.link!.url, /hospitals/);
  assert.ok(w.view('medha').upcoming.some((u) => u.kind === 'todo'));
  await pick(w, 'medha', 'later');
  while (card(w, 'medha')) await pick(w, 'medha', 'later');
  await w.chat('medha', 'what’s next?');
  assert.match(card(w, 'medha')!.text, /Still to do for your father/);
  await pick(w, 'medha', 'later');
  for (let i = 0; i < 8; i++) { if (card(w, 'medha')) await pick(w, 'medha', 'later'); else w.whatsNext('medha'); }
  while (card(w, 'medha')) await pick(w, 'medha', 'later');
  w.whatsNext('medha');
  assert.match(texts(w, 'medha').split('\n').at(-1)!, /still to do: \| Suresh: .*hospital/, 'never “nothing” while something is open');

  w.nextDay();
  assert.match(card(w, 'medha')!.text, /Still to do for your father/);
  await pick(w, 'medha', 'done');
  assert.match(card(w, 'medha')!.text, /tell your father/);
  w.nextDay();
  assert.doesNotMatch(card(w, 'medha')?.text ?? '', /Still to do/);
  assert.equal(w.view('priya').memories.length, 0);
});

test('sarvam: only actions become things to do', async () => {
  const fact = (english: string) => ({ english, hinglish: english, due_date: '', due_what: '', to_do: true });
  const reply = { reading: '', facts: [fact('A small operation is needed'), fact('Need to search for a hospital')], topic_ended: true, choice: '', own_question: '', own_question_devanagari: '' };
  const llm = { completeJson: async () => reply };
  const brain = sarvamBrain({ llm, talk: llm, yesNo: async () => 0, embed: async () => [], onCall() {}, onFail() {} });
  const { facts } = await brain.analyse({ topic: 'health', about: 'report', today: TODAY, asked: [], known: [], turns: [{ question: 'Report aa gayi?', answer: 'hospital dekhna padega' }] });
  assert.deepEqual(facts.map((f) => [f.en, !!f.todo]), [['A small operation is needed', false], ['Search for a hospital', true]]);
});
