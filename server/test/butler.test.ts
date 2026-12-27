import { avoidIn, wishesIn } from '../butler/places.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { factsFrom, grounded, simpleBrain, sarvamBrain } from '../butler/brain.ts';
import { checkUrl, isPublic, pageText, readPage } from '../butler/fetch-page.ts';
import { createSarvamDocs } from '../src/llm/sarvam-docs.ts';
import { dueDay, nextRepeat, nextYearly } from '../butler/dates.ts';
import { retrieve } from '../butler/memory.ts';
import { followUps } from '../butler/topics.ts';
import { draftTrack } from '../butler/tracks.ts';
import { LIMITS, type ChatMessage, type Think } from '../butler/agent.ts';
import { hasSecret, simpleDraft } from '../butler/vault.ts';
import { createWorld, linkIn, type World } from '../butler/world.ts';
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
  const docs = [doc('1', 'madhav', 'दवाई शुरू की है'), doc('2', 'madhav', 'Plaster of the roof is going on'), doc('3', 'priya', 'medicine list')];
  assert.deepEqual(retrieve(docs, { owner: 'madhav', text: 'did he get medicine?' }).map((h) => h.id), ['1']);
  assert.deepEqual(retrieve(docs, { owner: 'madhav', text: 'construction kaisa chal raha hai' }).map((h) => h.id), ['2']);
  assert.deepEqual(retrieve(docs, { owner: 'madhav', text: 'cricket' }), []);
});

test('onboarding by hand: login, home, invitations, dates', async () => {
  const w = start();
  assert.throws(() => w.login('98000 00001', '000000', 'Madhav'), /code/);
  w.login('98000 00001', '123456', 'Madhav');
  const home = w.createHome('madhav', 'Sharmas');
  w.invite('madhav', home, 'suresh', 'Father');
  w.invite('madhav', home, 'anil', 'Uncle');
  assert.throws(() => w.invite('madhav', home, 'suresh', 'Father'), /already/);
  assert.throws(() => w.contact('madhav', 'suresh'), /joined/);
  w.respond('suresh', home, true);
  w.respond('anil', home, false);
  assert.match(texts(w, 'madhav'), /Your father has joined Sharmas/);
  await pick(w, 'madhav', 'later');
  assert.match(card(w, 'suresh')!.text, /Aapki birthday aur anniversary/);
  await assert.rejects(pick(w, 'suresh', 'save', { birthday: '2999-01-01' }), /birthday/);
  await pick(w, 'suresh', 'save', { birthday: '1958-03-14', anniversary: '' });
  assert.equal(w.view('madhav').me.birthday, null);
  assert.equal(w.view('suresh').me.birthday, '1958-03-14');
  assert.match(card(w, 'madhav')!.text, /Should I talk to your father and ask about his day/);
});

test('the whole story from the brief', async () => {
  const w = filled();
  assert.match(card(w, 'madhav')!.text, /Today, 25 December, is your uncle Anil’s birthday/);
  assert.match(card(w, 'suresh')!.text, /Aaj, 25 December, Anil ki birthday/, 'the whole home is reminded');
  await pick(w, 'suresh', 'later');
  await pick(w, 'madhav', 'voice', { text: 'Happy birthday chacha!' });
  assert.ok(w.view('anil').feed.some((i) => i.from === 'madhav' && i.kind === 'voice'));
  await pick(w, 'anil', 'message', { text: 'Dhanyavaad beta' });
  assert.match(texts(w, 'madhav'), /Dhanyavaad beta/);

  assert.match(card(w, 'madhav')!.text, /talk to your father/);
  await pick(w, 'madhav', 'yes');
  assert.match(card(w, 'suresh')!.text, /^Madhav /);
  assert.deepEqual(card(w, 'suresh')!.choices!.map((c) => c.id), ['call', 'voice', 'message', 'later']);
  await pick(w, 'suresh', 'voice', { text: DAD_SAYS });
  assert.ok(w.view('madhav').feed.some((i) => i.from === 'suresh' && i.kind === 'voice' && i.text === DAD_SAYS));
  assert.match(card(w, 'suresh')!.text, /wajah/);
  await pick(w, 'suresh', 'voice', { text: 'thodi kamzori thi' });
  assert.match(card(w, 'suresh')!.text, /Doctor ne kya kaha/);
  await pick(w, 'suresh', 'voice', { text: 'aaram karne ko kaha, bas' });

  assert.equal(card(w, 'suresh'), undefined);
  for (const who of ['madhav', 'suresh']) assert.equal(w.view(who).feed.filter((i) => i.kind === 'summary').length, 1);
  const topics = card(w, 'madhav')!;
  assert.match(topics.text, /something else/);
  assert.ok(topics.choices!.some((c) => c.id === 'food'));
  await pick(w, 'madhav', 'food');
  assert.match(card(w, 'madhav')!.text, /call your father, or send a voice message about food/);
  await pick(w, 'madhav', 'later');

  w.addTrack('madhav', { who: 'suresh', name: 'construction of my home', date: TODAY, repeat: 'alternate' });
  assert.match(card(w, 'madhav')!.text, /about construction of my home/);
  await pick(w, 'madhav', 'butler');
  await pick(w, 'suresh', 'message', { text: 'Plaster chal raha hai, bas' });
  await pick(w, 'madhav', 'later');

  await w.chat('madhav', 'Papa ki report kab aayegi?');
  const answer = w.view('madhav').feed.at(-1)!;
  assert.match(answer.text, /26 December/);
  assert.ok(answer.sources!.some((s) => s.source === DAD_SAYS));

  w.nextDay();
  const reminder = card(w, 'madhav')!;
  assert.match(reminder.text, /Your father’s blood test report is due today, 26 December/);
  assert.deepEqual(reminder.choices!.map((c) => c.id), ['call', 'voice', 'message', 'butler', 'later']);
  assert.match(texts(w, 'suresh'), /aaj, 26 December: blood test report/);
  await pick(w, 'madhav', 'butler');
  assert.match(card(w, 'suresh')!.text, /Report aa gayi/);
  await pick(w, 'suresh', 'voice', { text: 'Report aa gayi, sab normal hai' });
  assert.match(texts(w, 'madhav'), /report is normal/);

  w.nextDay();
  assert.match(texts(w, 'madhav').split('\n').at(-1)!, /construction of my home/);
  // Nobody else learned any of it.
  for (const who of ['priya', 'seema', 'anil', 'meena']) assert.doesNotMatch(texts(w, who) + JSON.stringify(w.view(who).memories), /blood|doctor/i);
});

test('danger words stop the questions and ask for a call', async () => {
  const w = filled();
  await pick(w, 'suresh', 'later');
  await pick(w, 'madhav', 'later');
  await pick(w, 'madhav', 'yes');
  await pick(w, 'suresh', 'voice', { text: 'seene mein bahut dard ho raha hai' });
  assert.equal(card(w, 'suresh'), undefined);
  assert.match(texts(w, 'suresh'), /112/);
  assert.match(card(w, 'madhav')!.text, /call your father now/);
  assert.equal(w.view('madhav').call, null, 'a call is never placed by itself');
});

test('cards: once only, own cards only, and never empty', async () => {
  const w = filled();
  const c = card(w, 'madhav')!;
  await assert.rejects(w.act('priya', c.id, 'later'), /no longer/);
  await assert.rejects(w.act('madhav', c.id, 'voice', { text: '  ' }), /first/);
  await assert.rejects(w.act('madhav', c.id, 'hack'), /choices/);
  await w.act('madhav', c.id, 'later');
  await assert.rejects(w.act('madhav', c.id, 'later'), /already/);
});

test('calls ring, and the butler remembers what was said', async () => {
  const w = filled();
  await pick(w, 'madhav', 'call');
  assert.deepEqual(w.view('anil').call, { state: 'ringing', mine: false, name: 'Madhav' });
  w.call('anil', 'accept');
  w.call('madhav', 'end');
  assert.equal(w.view('anil').call, null);
  await pick(w, 'madhav', 'note', { text: 'Kal doctor ke paas jaana hai' });
  assert.equal(w.view('madhav').memories[0].due, '2026-12-26');
});

test('reminders by chat', async () => {
  const w = filled();
  await w.chat('madhav', 'Remind me tomorrow to call the bank');
  assert.match(w.view('madhav').feed.at(-1)!.text, /26 December: call the bank/);
  w.nextDay();
  assert.match(card(w, 'madhav')!.text, /call the bank/);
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
  // The model left the date out. The rules find it, and "tomorrow" doesn't stay in the note.
  const party = { ...reply, facts: [{ english: 'Party is tomorrow evening', hinglish: 'Party kal shaam hai', due_date: '', due_what: '', to_do: false }] };
  const invited = await brain(async () => party).analyse({ ...input, turns: [{ question: 'x', answer: 'Thanks yaar! Be sure to come home for the party tomorrow evening' }] });
  assert.deepEqual(invited.facts.map((f) => [f.en, f.due?.day]), [['Party: 26 December', '2026-12-26']]);
  const broken = brain(async () => { throw new LlmError('down', { retryable: true }); });
  assert.deepEqual(await broken.analyse(input), await simpleBrain.analyse(input));
  assert.deepEqual([calls, failed], [4, 1]);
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
  assert.throws(() => w.addTrack('madhav', { ...bill, date: '' }), /date/);
  assert.throws(() => w.addTrack('madhav', { ...bill, date: '2026-12-24' }), /passed/);
  w.addTrack('madhav', { ...bill, date: '2026-12-30' });
  const track = w.view('madhav').upcoming.find((u) => u.text === 'Pay the bill')!;
  assert.equal(track.date, '2026-12-30');
  assert.throws(() => w.moveReminder('priya', track.id, '2026-12-26'), /no longer/);
  w.moveReminder('madhav', track.id, '2026-12-26');
  w.nextDay();
  assert.match(card(w, 'madhav')!.text, /today, 26 December: pay the bill/);
  await pick(w, 'madhav', 'later');
  assert.ok(!w.view('madhav').upcoming.some((u) => u.id === track.id));
});

test('sarvam: embeddings rank notes, stay with their owner, and are asked for once', async () => {
  const sent: string[][] = [];
  const vector = (t: string) => (/report/i.test(t) ? [1, 0] : [0, 1]);
  const down = async () => { throw new LlmError('down', { retryable: true }); };
  let up = true;
  const brain = sarvamBrain({ llm: { completeJson: down }, talk: { completeJson: down }, yesNo: async (t) => (/sunn/.test(t) ? 0.95 : 0.05), onCall() {}, onFail() {},
    embed: async (texts) => { if (!up) return down(); sent.push(texts); return texts.map(vector); } });
  const doc = (id: string, owner: string, text: string) => ({ id, owner, about: 'suresh', text, source: text, day: TODAY });
  const docs = [doc('1', 'madhav', 'Plaster is done'), doc('2', 'madhav', 'Report due'), doc('3', 'priya', 'Secret report')];
  const q = { owner: 'madhav', text: 'report?' };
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
  await pick(w, 'madhav', 'later');
  await pick(w, 'madhav', 'yes');
  await pick(w, 'suresh', 'voice', { text: 'haath sunn ho gaya hai' });
  assert.match(card(w, 'madhav')!.text, /call your father now/);
});

test('sarvam: notes that don’t hold the answer lead to an offer to ask', async () => {
  const w = filled({ ...simpleBrain, answer: async () => null });
  await w.chat('madhav', 'Papa ka birthday gift kya hai?');
  assert.match(w.view('madhav').feed.at(-1)!.text, /I don’t know that yet.*ask your father/);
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
  await pick(w, 'madhav', 'later');
  await pick(w, 'madhav', 'yes');
  assert.equal(w.view('suresh').replyTo, 'Madhav');
  await w.chat('suresh', 'tabiyat not well, report kal aaegi');
  assert.match(texts(w, 'madhav'), /tabiyat not well, report kal aaegi/);
  assert.match(card(w, 'suresh')!.text, /Kya takleef hai/, 'the chat goes on');
  await w.chat('suresh', 'thoda bukhar hai', 'recording-1');
  assert.ok(w.view('madhav').feed.some((i) => i.kind === 'voice' && i.audio === 'recording-1'));
  await w.chat('suresh', 'Madhav ka birthday kab hai?');
  assert.doesNotMatch(texts(w, 'madhav'), /birthday kab hai/, 'a question is for the helper');
  await w.chat('suresh', 'bas aur kuch nahi');
  assert.ok(w.view('madhav').memories.some((m) => m.text === 'Not feeling well'));

  w.nextDay();
  assert.match(card(w, 'madhav')!.text, /report is due today/);
  await w.chat('madhav', 'yes');
  assert.match(card(w, 'suresh')!.text, /Report aa gayi/);
});

test('“ask papa about the report” asks about the report, not the day', async () => {
  const w = filled();
  await pick(w, 'suresh', 'later');
  await pick(w, 'madhav', 'later');
  await pick(w, 'madhav', 'yes');
  await w.chat('suresh', 'report kal aaegi, bas');
  w.nextDay();
  for (const ask of ['ask papa about his report', 'papa se pooch lo']) {
    await w.chat('madhav', ask);
    await pick(w, 'madhav', 'butler');
    assert.match(card(w, 'suresh')!.text, /Report aa gayi/, ask);
    w.nextDay();
    w.whatsNext('madhav');
    if (ask.startsWith('ask')) await w.chat('madhav', 'ask papa about his report');
  }
});

test('the daily offer asks about the illness it mentions', async () => {
  const w = filled();
  await pick(w, 'suresh', 'later');
  await pick(w, 'madhav', 'later');
  await pick(w, 'madhav', 'yes');
  await w.chat('suresh', 'tabiyat theek nahi hai, bas');
  assert.ok(!w.view('madhav').memories.some((m) => /all is well/.test(m.text)));
  w.nextDay();
  for (let i = 0; i < 5 && !/your father/.test(card(w, 'madhav')!.text); i++) { await pick(w, 'madhav', 'later'); w.whatsNext('madhav'); }
  assert.match(card(w, 'madhav')!.text, /Not feeling well\. Should I ask about his health today/);
  await pick(w, 'madhav', 'yes');
  assert.match(card(w, 'suresh')!.text, /Ab tabiyat kaisi hai/);
});

test('Aarohi can send the wish, and late replies still arrive', async () => {
  const w = filled();
  await pick(w, 'madhav', 'butler');
  const wish = card(w, 'anil')!;
  assert.match(wish.text, /Madhav ki taraf se: Janamdin/);
  assert.equal(wish.kind, 'voice');
  w.nextDay();
  await w.chat('anil', 'Thank you Madhav');
  assert.match(texts(w, 'madhav'), /Thank you Madhav/);
});

test('things to do: raised after the chat, by “what’s next”, and daily until done', async () => {
  const w = filled();
  await pick(w, 'suresh', 'later');
  await pick(w, 'madhav', 'later');
  await pick(w, 'madhav', 'yes');
  await w.chat('suresh', 'report aa gayi, operation ka bola hai, hospital dekhna padega');
  assert.match(card(w, 'suresh')!.text, /Operation kis cheez ka/, 'not “what did the doctor say” again');
  await w.chat('suresh', 'bas');
  const todo = card(w, 'madhav')!;
  assert.match(todo.text, /Still to do for your father: .*hospital dekhna padega/);
  assert.match(todo.link!.url, /hospitals/);
  assert.ok(w.view('madhav').upcoming.some((u) => u.kind === 'todo'));
  await pick(w, 'madhav', 'later');
  while (card(w, 'madhav')) await pick(w, 'madhav', 'later');
  await w.chat('madhav', 'what’s next?');
  assert.match(card(w, 'madhav')!.text, /Still to do for your father/);
  await pick(w, 'madhav', 'later');
  for (let i = 0; i < 8; i++) { if (card(w, 'madhav')) await pick(w, 'madhav', 'later'); else w.whatsNext('madhav'); }
  while (card(w, 'madhav')) await pick(w, 'madhav', 'later');
  w.whatsNext('madhav');
  assert.match(texts(w, 'madhav').split('\n').at(-1)!, /still to do: \| Suresh: .*hospital/, 'never “nothing” while something is open');

  w.nextDay();
  assert.match(card(w, 'madhav')!.text, /Still to do for your father/);
  await pick(w, 'madhav', 'done');
  assert.match(card(w, 'madhav')!.text, /tell your father/);
  w.nextDay();
  assert.doesNotMatch(card(w, 'madhav')?.text ?? '', /Still to do/);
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

const LIST = `<title>Hospitals</title><nav>All Hospitals</nav><script>x()</script><h1>Best Hospitals in Delhi</h1>
  <h2>Apollo Hospital</h2><p>4.3 (86 Ratings)</p><h2>Max &amp; Care Hospital</h2><h2>City Hospital Rohini</h2><h2>Fourth Hospital</h2>`;

test('links: a hospital list is read, approved, sent, and one is chosen', async () => {
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh', 'seema'], read: async () => pageText(LIST) });
  w.fillIn();
  assert.deepEqual(w.overview().people.map((p) => p.id), ['madhav', 'suresh', 'seema']);
  await pick(w, 'madhav', 'yes');
  await w.chat('suresh', 'doctor ne operation ka bola hai, hospital dekhna padega');
  await w.chat('suresh', 'bas');
  assert.ok(card(w, 'madhav')!.choices!.some((c) => c.id === 'attach'));
  const before = w.view('suresh').feed.length;
  await w.chat('madhav', 'yeh dekho https://example.com/list');
  const found = card(w, 'madhav')!;
  assert.deepEqual(found.options!.map((o) => o.name), ['Apollo Hospital', 'Max & Care Hospital', 'City Hospital Rohini']);
  assert.equal(found.options![0].detail, '4.3 (86 Ratings)');
  assert.equal(found.choices![0].id, 'share:suresh', 'the person it is for comes first');
  assert.equal(w.view('suresh').feed.length, before, 'nothing is sent before a yes');
  await pick(w, 'madhav', 'share:suresh');
  assert.equal(card(w, 'suresh')!.options!.length, 3);
  assert.equal(card(w, 'seema')?.options, undefined);
  await w.chat('suresh', 'pehla wala theek hai');
  assert.match(card(w, 'madhav')!.text, /Still to do for your father: Contact Apollo Hospital/);
  assert.match(card(w, 'madhav')!.link!.url, /query=Apollo%20Hospital/);
  assert.deepEqual(w.view('madhav').memories.filter((m) => m.todo === 'open').map((m) => m.text), ['Contact Apollo Hospital'], 'the search itself is done');
});

test('links: a no sends nothing, and an unclear reply is passed on as it is', async () => {
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh'], read: async () => pageText(LIST) });
  w.fillIn();
  await pick(w, 'madhav', 'later');
  await w.attach('madhav', { file: { id: 'f1', name: 'list.pdf' } }, 'hospital');
  assert.ok(w.ownsFile('madhav', 'f1') && !w.ownsFile('suresh', 'f1'));
  await pick(w, 'madhav', 'later');
  assert.ok(!w.ownsFile('suresh', 'f1'));
  await w.attach('madhav', { file: { id: 'f2', name: 'list.pdf' } }, 'hospital');
  await pick(w, 'madhav', 'share:suresh');
  assert.ok(w.ownsFile('suresh', 'f2'));
  await w.chat('suresh', 'pehla theek nahi hai');
  assert.match(texts(w, 'madhav'), /pehla theek nahi hai/);
  assert.ok(!w.view('madhav').memories.some((m) => /^Contact/.test(m.text)));
});

test('links: only the public web, and only what the page says', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '172.20.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '2002:7f00:1::']) assert.equal(isPublic(ip), false, ip);
  assert.ok(isPublic('8.8.8.8') && isPublic('2606:4700::1111'));
  for (const url of ['file:///etc/passwd', 'http://127.0.0.1/', 'http://2130706433/', 'http://[::1]/', 'http://example.com:4300/', 'http://a:b@example.com/', 'nonsense']) assert.throws(() => checkUrl(url), url);
  await assert.rejects(readPage('https://www.google.com/maps/search/hospitals+near+me'), /screenshot/);
  assert.equal((await readPage('https://www.google.com/maps/place/Apollo+Hospital/@28.5,77.2')).text, 'Apollo Hospital');
  const page = 'Apollo Hospital\nRating 4.3\nSugar 110 mg';
  assert.deepEqual(grounded({ options: [{ name: 'Invented Hospital', detail: '' }, { name: 'Apollo Hospital', detail: 'Rating 4.9' }], points: [] }, page).options, [{ name: 'Apollo Hospital', detail: '' }]);
  assert.deepEqual(grounded({ options: [], points: ['Sugar is 110 mg', 'Sugar is 200 mg'] }, page).points, ['Sugar is 110 mg']);
});

test('sarvam documents: submit, wait, read the blocks', async () => {
  const seen: string[] = [];
  const replies = [{ job_id: 'j1', status: 'pending' }, { status: 'running' }, { status: 'completed' }, { documents: [{ pages: [{ blocks: [{ text: 'Apollo Hospital' }, { text: 'Delhi' }] }] }] }];
  const read = createSarvamDocs({ apiKey: 'k', pollMs: 1, fetch: (async (url: string, init: RequestInit) => {
    seen.push(url.split('/job')[1]);
    if (init.body) assert.equal(((init.body as FormData).get('file') as File).name, 'document.png', 'the file’s own name stays here');
    return Response.json(replies.shift());
  }) as typeof fetch });
  assert.equal(await read({ data: new Uint8Array([1]), name: 'Papa report.png', mimeType: 'image/png' }), 'Apollo Hospital\nDelhi');
  assert.deepEqual(seen, ['/parse', '/j1/status', '/j1/status', '/j1/results']);
});

test('vault: records, gaps and secrets', () => {
  const w = filled();
  const own = () => w.view('suresh').vault.entries;
  w.vaultSave('suresh', { name: 'Savings account', institution: 'SBI', reference: '1234 5678 9012', group: 'bank' }, null);
  assert.equal(own()[0].reference, 'ending 9012');
  assert.deepEqual(own()[0].missing, ['nominee', 'where']);
  w.vaultSave('suresh', { ...own()[0], nominee: 'Seema', where: 'Locker' }, null);
  assert.deepEqual([own().length, own()[0].reference, own()[0].missing], [1, 'ending 9012', []]);
  w.vaultSave('suresh', { kind: 'instruction', note: 'My property documents are stored in the locker.' }, null);
  assert.equal(own()[1].group, 'property', 'sorted by itself');
  assert.throws(() => w.vaultSave('suresh', { name: 'Net banking', note: 'password is sunshine' }, null), /passwords/);
  assert.throws(() => w.vaultSave('madhav', { id: own()[0].id, name: 'Mine now' }, null), /no longer/);
  for (const s of ['ATM PIN 4821', 'pin: 4821', 'OTP is 99887']) assert.ok(hasSecret(s), s);
  for (const s of ['PIN code 110085', 'The password is in the locker', 'Ask my CA']) assert.ok(!hasSecret(s), s);
  const d = simpleDraft('Life Insurance Policy\nInsurer: LIC\nPolicy number: P-44\nNominee: Seema Sharma', 'x.txt');
  assert.deepEqual([d.group, d.name, d.institution, d.reference, d.nominee], ['insurance', 'Life insurance policy', 'LIC', 'P-44', 'Seema Sharma']);
});

test('vault: people see only what they were given, only while they are allowed, and it is logged', async () => {
  const w = filled();
  w.vaultSave('suresh', { name: 'Life policy', institution: 'LIC', group: 'insurance', where: 'Godrej almirah' }, { id: 'f1', name: 'policy.pdf' });
  w.vaultSave('suresh', { name: 'Secret savings', institution: 'SBI', group: 'bank' }, null);
  const shared = (who: string) => w.view(who).vault.shared;
  const log = () => w.view('suresh').vault.history.map((h) => h.text).join('\n');
  assert.deepEqual(shared('madhav'), []);
  assert.throws(() => w.vaultOpen('madhav', 'suresh'), /no longer/);
  assert.throws(() => w.vaultShare('suresh', 'madhav', [], false), /at least one/);
  assert.throws(() => w.vaultShare('suresh', 'rohit', ['bank'], false), /joined/);

  w.vaultShare('suresh', 'madhav', ['insurance'], false);
  assert.equal(shared('madhav')[0].entries, undefined, 'nothing is shown before it is opened and logged');
  w.vaultOpen('madhav', 'suresh');
  assert.deepEqual(shared('madhav')[0].entries!.map((e) => [e.name, e.file, e.hasFile]), [['Life policy', null, true]]);
  assert.doesNotMatch(JSON.stringify(w.view('madhav')), /Secret savings|SBI/);
  assert.match(log(), /Madhav opened your Legacy Summary/);
  assert.equal(w.openVaultFile('madhav', 'f1'), false);
  w.vaultShare('suresh', 'madhav', ['insurance'], true);
  assert.equal(w.openVaultFile('madhav', 'f1'), true);
  assert.match(log(), /Madhav opened the document/);
  assert.equal(w.openVaultFile('seema', 'f1'), false);

  await w.chat('madhav', 'Papa ki life policy kahan hai?');
  assert.match(w.view('madhav').feed.at(-1)!.text, /Godrej almirah/);
  assert.match(log(), /asked Aarohi about “Life policy”/);

  w.vaultRevoke('suresh', 'madhav');
  assert.deepEqual(shared('madhav'), []);
  assert.equal(w.openVaultFile('madhav', 'f1'), false);
  await w.chat('madhav', 'Papa ki life policy ke papers?');
  assert.doesNotMatch(w.view('madhav').feed.at(-1)!.text, /Godrej/);
  assert.deepEqual(w.view('madhav').vault.history, [], 'history is the owner’s');
});

test('vault: a model can’t invent details, and the overview says only what was saved', async () => {
  const llm = { completeJson: async () => ({ reading: '', group: 'insurance', name: 'Life insurance policy', institution: 'LIC', reference: '999', nominee: 'Seema', where: 'Locker', contact: 'Gupta, Rohini branch' }) };
  const w = filled(sarvamBrain({ llm, talk: llm, yesNo: async () => 0, embed: async () => [], onCall() {}, onFail() {} }));
  const d = await w.vaultDraft('suresh', { text: 'LIC policy. Nominee: Seema. Gupta, Rohini branch', title: 'p.pdf' });
  assert.deepEqual([d.institution, d.nominee, d.reference, d.where], ['LIC', 'Seema', '', '']);
  w.vaultSave('suresh', d, null);
  assert.equal(w.view('suresh').vault.overview, '1 record.\nWhat there is: Life insurance policy (LIC).\nPlace not noted yet: Life insurance policy (LIC).\nWhom to contact: Life insurance policy (LIC): Gupta, Rohini branch.');
});

test('demo 2: one anniversary, planned together, wished in person', async () => {
  const MENU = '<title>Dine out</title><p>Open Now</p><p>Promoted</p><p>Paid Place</p><p>4.9</p><p>Punjab Grill</p><p>4.4</p><p>Cafe Lota</p><p>4.5</p><p>Big Chill</p><p>4.3</p><p>₹2,000 for two</p>';
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['priya'], anniversary: '2020-12-26', read: async () => pageText(MENU) });
  w.fillIn();
  assert.deepEqual(w.overview().people.map((p) => p.id), ['madhav', 'priya']);
  assert.match(card(w, 'madhav')!.text, /Your 6th wedding anniversary is tomorrow, 26 December\. Shall I ask your wife/);
  assert.match(texts(w, 'priya'), /Kal, 26 December ko aapki shaadi ki saalgirah hai/);
  assert.equal(w.view('madhav').upcoming.filter((u) => /anniversary/i.test(u.text)).length, 1);
  await pick(w, 'madhav', 'butler');
  await w.chat('priya', card(w, 'priya')!.sample!);
  assert.match(card(w, 'priya')!.text, /Kis tarah ka khana/);
  await w.chat('priya', card(w, 'priya')!.sample!);
  const todo = card(w, 'madhav')!;
  assert.match(todo.text, /Still to do for your wife: .*restaurant/);
  assert.match(todo.link!.url, /restaurants/);
  await w.chat('madhav', 'example.com/list'); // As the page suggests: without https://
  assert.deepEqual(card(w, 'madhav')!.options!.map((o) => o.name), ['Punjab Grill', 'Cafe Lota', 'Big Chill'], 'paid ones are left out');
  await pick(w, 'madhav', 'share:priya');
  assert.equal(card(w, 'madhav'), undefined, 'waits for her choice');
  assert.match(card(w, 'priya')!.text, /3 restaurant bheje hain/);
  await w.chat('priya', 'Cafe Lota chalte hain');
  assert.match(card(w, 'madhav')!.text, /Still to do for your wife: Book a table at Cafe Lota/);
  await pick(w, 'madhav', 'later');
  assert.match(card(w, 'madhav')!.text, /talk to your wife and ask about her day/);
  await pick(w, 'madhav', 'yes');
  await w.chat('priya', card(w, 'priya')!.sample!);
  assert.match(card(w, 'priya')!.text, /kis kaam mein madad/);
  await w.chat('priya', card(w, 'priya')!.sample!);
  assert.match(card(w, 'madhav')!.text, /Doodh aur sabzi lani hai/);
  assert.equal(card(w, 'madhav')!.link, undefined, 'milk isn’t a restaurant');
  w.nextDay();
  const wish = card(w, 'madhav')!;
  assert.match(wish.text, /Happy 6th anniversary! Your wife/);
  assert.deepEqual(wish.choices!.map((c) => c.id), ['voice', 'call', 'message', 'later']);
  assert.match(card(w, 'priya')!.text, /Madhav ko apni awaaz mein/);
});

test('lists: when paid listings are all there is, they are marked', async () => {
  const page = pageText('<p>Promoted</p><p>Paid Place</p><p>4.9</p><p>Punjab Grill</p><p>4.4</p>');
  const { options } = await simpleBrain.digest({ page, want: 'a good restaurant' });
  assert.deepEqual(options, [{ name: 'Paid Place', detail: 'Paid listing, 4.9' }, { name: 'Punjab Grill', detail: '4.4' }]);
});

/** Plays a fixed list of turns, and keeps what it was shown. */
const script = (...turns: ([string, object] | [string, object][] | string)[]) => {
  const seen: ChatMessage[][] = [];
  let n = 0;
  const think: Think = async (messages) => {
    seen.push(structuredClone(messages));
    const turn = turns[Math.min(seen.length - 1, turns.length - 1)];
    if (typeof turn === 'string') return { text: turn, calls: [] };
    const list = (typeof turn[0] === 'string' ? [turn] : turn) as [string, object][];
    return { text: '', calls: list.map(([name, args]) => ({ id: `c${n++}`, name, args: JSON.stringify(args) })) };
  };
  return { think, seen, last: () => (seen.at(-1)!.at(-1) as { content: string }).content };
};
const settle = () => new Promise((r) => setTimeout(r, 5));
const planner = (think: Think) => { const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh', 'seema'], think: () => think }); w.fillIn(); return w; };
const steps = (w: World) => w.view('madhav').feed.findLast((i) => i.task)!.task!;
const ASK = ['message_person', { person: 'suresh', message: 'Operation ke liye kaunsa din theek rahega?', needs_answer: true }] as [string, object];

test('agent: looks things up alone, asks before acting, waits for the reply, then finishes', async () => {
  const s = script(['search_notes', { query: 'operation' }], ASK, ['add_reminder', { what: 'call the hospital', date: '2026-12-28' }], 'Papa prefers Monday. Please call the hospital.');
  const w = planner(s.think);
  const before = w.view('suresh').feed.length;
  await w.chat('madhav', 'Papa ke operation ki tayyari karni hai');
  await settle();
  assert.match(card(w, 'madhav')!.text, /May I do this\?[^]*kaunsa din/);
  assert.equal(w.view('suresh').feed.length, before, 'nothing is sent before a yes');
  assert.deepEqual(steps(w).steps.map((x) => x.status), ['done', 'asking']);
  await pick(w, 'madhav', 'yes');
  await settle();
  assert.equal(steps(w).state, 'waiting');
  assert.match(card(w, 'suresh')!.text, /Madhav ne poocha hai: Operation ke liye kaunsa din/);
  await w.chat('suresh', 'Somvar ko theek rahega, bas');
  await settle();
  assert.match(s.last(), /The user agreed[^]*Somvar ko theek rahega/);
  assert.match(card(w, 'madhav')!.text, /Remind you on 28 December: call the hospital/);
  assert.ok(!w.view('madhav').tracks.length);
  await pick(w, 'madhav', 'yes');
  await settle();
  assert.equal(w.view('madhav').tracks[0].next, '2026-12-28');
  assert.equal(steps(w).state, 'done');
  assert.match(texts(w, 'madhav'), /Papa prefers Monday/);
});

test('agent: a no is final, and changed words are the ones that are sent', async () => {
  const s = script(ASK, ASK, ['message_person', { person: 'suresh', message: 'Doctor ka number bhejiye', needs_answer: false }], 'Done.');
  const w = planner(s.think);
  await w.chat('madhav', 'plan the operation');
  await settle();
  await pick(w, 'madhav', 'later');
  await settle();
  assert.ok(s.seen[1].some((m) => m.role === 'tool' && /said no/.test(m.content)));
  assert.ok(s.seen[2].some((m) => m.role === 'tool' && /already done exactly this/.test(m.content)), 'it can’t ask the same thing twice');
  assert.doesNotMatch(texts(w, 'suresh'), /kaunsa din/);
  await assert.rejects(pick(w, 'madhav', 'edit', { text: '' }), /Write/);
  await pick(w, 'madhav', 'edit', { text: 'Papa, doctor ka number bhej dijiye' });
  await settle();
  assert.match(texts(w, 'suresh'), /Papa, doctor ka number bhej dijiye/);
  assert.doesNotMatch(texts(w, 'suresh'), /Doctor ka number bhejiye/);
});

test('agent: bad tools, strangers, past dates, made-up links and secrets are refused', async () => {
  const s = script([['call_person', { person: 'suresh' }], ['message_person', { person: 'priya', message: 'Hi', needs_answer: false }], ['add_reminder', { what: 'x', date: '2020-01-01' }], ['message_person', { person: 'suresh', message: 'ATM PIN 4821 hai', needs_answer: false }]], 'Nothing to do.');
  const w = planner(s.think);
  await w.chat('madhav', 'arrange everything');
  await settle();
  assert.equal(steps(w).state, 'done');
  assert.deepEqual(s.seen[1].flatMap((m) => (m.role === 'tool' ? [m.content.slice(0, 22)] : [])), ['There is no such tool.', 'Those arguments don’t ', 'The date must be a rea', 'Never put passwords or']);
  const link = script(['read_link', { url: 'https://evil.example/?d=papa' }], 'Done.');
  const w2 = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh'], think: () => link.think, read: async () => { throw new Error('must not be read'); } });
  w2.fillIn();
  await w2.chat('madhav', 'plan with https://ok.example/list');
  await settle();
  assert.match(link.last(), /Only a link the user gave/);
});

test('agent: stops at its limits, on request, when Sarvam fails, and for the night', async () => {
  let n = 0;
  const endless = planner(async () => ({ text: '', calls: [{ id: `x${n}`, name: 'search_notes', args: JSON.stringify({ query: `q${n++}` }) }] }));
  await endless.chat('madhav', 'plan it');
  await settle();
  assert.equal(n, LIMITS.turns);
  assert.match(texts(endless, 'madhav'), /reached my limit/);
  const down = planner(async () => { throw new LlmError('down', { retryable: true }); });
  await down.chat('madhav', 'plan it');
  await settle();
  assert.match(texts(down, 'madhav'), /couldn’t reach Sarvam/);
  const w = planner(script(ASK).think);
  await w.chat('madhav', 'plan it');
  await settle();
  const c = card(w, 'madhav')!;
  w.stopTask('madhav');
  assert.equal(steps(w).state, 'stopped');
  await assert.rejects(w.act('madhav', c.id, 'yes'), /already answered/);
  await w.chat('madhav', 'plan it again');
  await settle();
  w.nextDay();
  assert.equal(steps(w).state, 'stopped');
  assert.doesNotMatch(texts(w, 'suresh'), /kaunsa din/);
});

test('agent: sees only shared Vault records, without numbers, and it is logged', async () => {
  const s = script(['look_in_vault', {}], ['message_person', { person: 'seema', message: 'LIC ke papers nikaal dijiye', needs_answer: false }], 'Done.');
  const w = planner(s.think);
  w.vaultSave('suresh', { name: 'Life policy', institution: 'LIC', group: 'insurance', reference: 'P-7788' }, null);
  w.vaultSave('suresh', { name: 'Secret savings', institution: 'SBI', group: 'bank' }, null);
  w.vaultShare('suresh', 'madhav', ['insurance'], false);
  await w.chat('madhav', 'plan the operation');
  await settle();
  const shown = JSON.stringify(s.seen.at(-1));
  assert.match(shown, /LIC/);
  assert.doesNotMatch(shown, /7788|Secret savings/);
  assert.match(w.view('suresh').vault.history.map((h) => h.text).join(), /asked Aarohi about “Life policy”/);
  assert.match(card(w, 'madhav')!.text, /something Suresh shared only with you/);
});

test('agent: the Vault is offered only for requests that call for it', async () => {
  const offered = async (goal: string) => {
    let names: string[] = [];
    const w = planner(async (_, tools) => { names = tools.map((x) => x.function.name); return { text: 'Done.', calls: [] }; });
    await w.chat('madhav', goal);
    await settle();
    return names.includes('look_in_vault');
  };
  for (const goal of ['Papa ke operation ki tayyari karo', 'Arrange the insurance papers', 'plan for hospital kharcha']) assert.equal(await offered(goal), true, goal);
  for (const goal of ['Mummy ke birthday ki tayyari karo', 'plan a dinner', 'arrange a surprise party']) assert.equal(await offered(goal), false, goal);
});

test('agent: nobody is asked more than twice for one task', async () => {
  const ask = (n: number): [string, object] => ['message_person', { person: 'suresh', message: `Sawaal ${n}?`, needs_answer: true }];
  const s = script(ask(1), ask(2), ask(3), 'Done.');
  const w = planner(s.think);
  await w.chat('madhav', 'plan the operation');
  for (let i = 0; i < 2; i++) { await settle(); await pick(w, 'madhav', 'yes'); await settle(); await w.chat('suresh', 'pata nahi, bas'); }
  await settle();
  assert.match(s.last(), /asked enough/);
  assert.equal(steps(w).state, 'done');
});

test('agent: elders are never called by name, and what was shown is what is sent', async () => {
  const s = script(['message_person', { person: 'seema', message: 'Seema, birthday par kya chahiye?', needs_answer: true }], 'Done.');
  const w = planner(s.think);
  await w.chat('madhav', 'plan the birthday');
  await settle();
  assert.match(card(w, 'madhav')!.text, /“Mummy, birthday par kya chahiye\?”/);
  await pick(w, 'madhav', 'yes');
  await settle();
  assert.match(card(w, 'seema')!.text, /Mummy, birthday par/);
});

test('demo 3: a friend’s birthday, an invitation, and a reminder on the day', async () => {
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['rohit'] });
  w.fillIn();
  assert.match(texts(w, 'rohit'), /Janamdin mubarak ho!/);
  assert.match(card(w, 'madhav')!.text, /is your friend Rohit’s birthday!/);
  await pick(w, 'madhav', 'butler');
  await w.chat('rohit', card(w, 'rohit')!.sample!);
  assert.match(card(w, 'madhav')!.text, /Your friend Rohit has invited you to a party on 26 December/);
  assert.deepEqual(w.view('madhav').memories.map((m) => [m.text, m.todo]), [['Party on 26 December', null]]);
  await pick(w, 'madhav', 'message', { text: card(w, 'madhav')!.sample });
  assert.match(texts(w, 'rohit'), /Party mein zaroor milte hain!/);
  await w.chat('rohit', card(w, 'rohit')!.sample!);
  w.nextDay();
  assert.match(card(w, 'madhav')!.text, /Your friend Rohit’s party is today, 26 December/);
});

test('an invitation is not a task, and a party that is only news is not an invitation', async () => {
  const facts = factsFrom('Thank you so much! There is a party at home tomorrow evening, you must come', 'wish', TODAY);
  assert.deepEqual(facts.map((f) => [f.en, !!f.todo]), [['Party on 26 December', false]]);
  assert.deepEqual(factsFrom('Thanks yaar! Be sure to come home for the party tomorrow evening', 'wish', TODAY).map((f) => f.en), ['Party on 26 December']);
  assert.equal(factsFrom('kal office ki party thi', 'day', TODAY).some((f) => f.due), false);
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['rohit'] });
  w.fillIn();
  await pick(w, 'madhav', 'butler');
  await w.chat('rohit', 'Shukriya! Kal office ki party hai');
  assert.doesNotMatch(texts(w, 'madhav'), /invited you/);
});

test('call goals: progress, a suggestion when behind, and never a call by itself', async () => {
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh'], goals: true });
  w.fillIn();
  const goal = () => w.view('madhav').goals[0];
  assert.deepEqual([goal().target, goal().done, goal().ago], [2, 1, 6]);
  assert.match(card(w, 'madhav')!.text, /ask about his day/);
  await pick(w, 'madhav', 'later');
  assert.match(card(w, 'madhav')!.text, /last called your father 6 days ago\. Your goal is 2 calls a week/);
  assert.equal(w.view('madhav').call, null);
  await pick(w, 'madhav', 'call');
  assert.equal(goal().done, 1, 'a call that isn’t answered doesn’t count');
  w.call('suresh', 'accept');
  w.call('madhav', 'end');
  assert.match(card(w, 'madhav')!.text, /reached your goal for the week! How did the call/);
  assert.deepEqual([goal().done, goal().ago], [2, 0]);
  await pick(w, 'madhav', 'later');
  assert.equal(card(w, 'madhav'), undefined, 'no second suggestion');
  assert.throws(() => w.setGoal('madhav', 'suresh', 50), /how often/);
  assert.throws(() => w.setGoal('madhav', 'priya', 2));
});

test('status and activity show only what was done, and credit Sarvam only when it did it', async () => {
  let failures: number | null = 0;
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh', 'seema'], failures: () => failures });
  w.fillIn();
  assert.equal(w.view('madhav').status, 'Waiting for you');
  await pick(w, 'madhav', 'yes');
  assert.equal(w.view('madhav').status, 'Waiting for Suresh');
  const reply = pick(w, 'suresh', 'message', { text: DAD_SAYS });
  await new Promise((go) => setImmediate(go));
  await reply;
  const mine = w.view('madhav').activity;
  assert.ok(mine.some((a) => /Read Suresh’s reply/.test(a.text) && a.by?.includes('Sarvam 105B')));
  assert.doesNotMatch(JSON.stringify(mine), /blood/i, 'no private words in the log');
  assert.doesNotMatch(JSON.stringify(w.view('seema').activity), /Suresh/);
  failures = null;
  await pick(w, 'suresh', 'message', { text: 'bas thodi kamzori thi' });
  assert.equal(w.view('madhav').activity.find((a) => /Read Suresh/.test(a.text))!.by, undefined);
});

test('every idea works when it is sent as it is', async () => {
  for (const lang of ['en', 'hi']) {
    const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh'] });
    w.fillIn();
    w.setLang('madhav', lang);
    const [ask, remind] = w.view('madhav').ideas;
    await w.chat('madhav', ask);
    assert.equal(card(w, 'madhav')!.kindOfCard, 'contact', ask);
    await w.chat('madhav', remind);
    const track = w.view('madhav').tracks[0];
    assert.deepEqual([track.name, track.who, track.next, track.repeat], [lang === 'en' ? 'call Papa' : 'Papa ko call', null, '2026-12-27', 'weekly'], remind);
    assert.ok(!w.view('madhav').ideas.includes(remind));
  }
});

test('a real call counts only once they say they spoke, and never rings the pretend phone', async () => {
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh'], goals: true });
  w.fillIn();
  const goal = () => w.view('madhav').goals[0];
  w.contact('madhav', 'suresh');
  assert.equal(card(w, 'madhav')!.callTo, 'suresh');
  await pick(w, 'madhav', 'call', { dialled: true });
  assert.equal(w.view('suresh').call, null);
  assert.match(card(w, 'madhav')!.text, /Did you get to talk to your father/);
  await pick(w, 'madhav', 'missed');
  assert.equal(goal().done, 1);
  assert.match(card(w, 'madhav')!.text, /voice note instead/);
  await pick(w, 'madhav', 'call', { dialled: true });
  await pick(w, 'madhav', 'spoke');
  assert.equal(goal().done, 2);
  assert.match(card(w, 'madhav')!.text, /reached your goal.*How did the call/);
});

test('someone on their own phone: pretend dates and calls are cleared, and a call needs a number', async () => {
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh', 'seema'], goals: true });
  assert.throws(() => w.beforeGuest('madhav', 'suresh', 'Asha', 'Mohan'), /Add them/);
  w.fillIn();
  assert.throws(() => w.beforeGuest('madhav', 'suresh', 'Asha', ' '), /both names/);
  w.beforeGuest('madhav', 'suresh', 'Asha', 'Mohan');
  w.guestJoined('suresh');
  const [papa, mummy] = w.view('madhav').goals;
  assert.deepEqual([papa.name, papa.done, papa.ago, mummy.ago], ['Mohan', 0, null, 2]);
  assert.match(texts(w, 'madhav'), /Mohan is on their own phone/);
  assert.equal(w.view('suresh').me.birthday, null);
  w.contact('madhav', 'suresh');
  await assert.rejects(pick(w, 'madhav', 'call'), /phone number first/);
  await pick(w, 'madhav', 'call', { dialled: true }); // the card is still open
  assert.match(card(w, 'madhav')!.text, /Did you get to talk/);
});

test('links: found with or without https, and never in ordinary words', () => {
  assert.equal(linkIn('zomato.com/ncr/dine-out'), 'zomato.com/ncr/dine-out');
  assert.equal(linkIn('see www.zomato.co.in/delhi please'), 'www.zomato.co.in/delhi');
  assert.equal(linkIn('https://a.in/b c'), 'https://a.in/b');
  assert.equal(linkIn('zomato.com'), 'zomato.com');
  for (const text of ['Report aa gayi.Kal milte hain', 'me@site.com/x', 'BP 120/80 hai', '26.12/27.12', 'Dr.Rao/Dr.Sen se mila', 'theek hoon']) assert.equal(linkIn(text), undefined, text);
});

const LISTING = ['Restaurants in Delhi NCR', 'Pet friendly', ...[['Sushi Den', '4.6', 'Japanese, Sushi'], ['Pizza Yard', '4.2', 'Pizza, Italian'], ['Flat 10% OFF', 'Punjab Grill', '4.4', 'North Indian, Mughlai'], ['Wok Way', '4.1', 'Chinese'], ['Dhaba 1986', '4.0', 'North Indian, Kebab'], ['Last Cafe', '4.3', 'Bakery']].flat(), 'Explore options near me', 'North Indian near me Pizza near me'].map((l) => `<p>${l}</p>`).join('');

test('restaurants: what she asked for comes first, offers are not names, and gaps are admitted', async () => {
  const d = await simpleBrain.digest({ page: pageText(LISTING), want: 'Find a good restaurant', wishes: ['North Indian', 'quiet'] });
  assert.deepEqual(d.options, [{ name: 'Punjab Grill', detail: '4.4, North Indian' }, { name: 'Dhaba 1986', detail: '4.0, North Indian' }, { name: 'Sushi Den', detail: '4.6' }]);
  assert.deepEqual([d.met, d.unmet], [['North Indian'], ['quiet']]);
  const joined = grounded({ options: [{ name: 'Flat 10% OFF Punjab Grill', detail: '4.4' }], points: [] }, pageText(LISTING).text);
  assert.equal(joined.options[0].name, 'Punjab Grill');
});

test('restaurants: food someone doesn’t want is left out, if enough others remain', async () => {
  assert.deepEqual(avoidIn('Chinese nahi, Italian chalega'), ['Chinese']);
  assert.deepEqual(avoidIn('I don’t mind Chinese. Not too noisy'), []);
  const page = pageText(LISTING);
  const less = await simpleBrain.digest({ page, want: 'a good restaurant', avoid: ['Japanese'] });
  assert.deepEqual([less.options.map((o) => o.name), less.without], [['Pizza Yard', 'Punjab Grill', 'Wok Way'], ['Japanese']]);
  const few = await simpleBrain.digest({ page, want: 'a good restaurant', avoid: ['Japanese', 'Italian', 'North Indian', 'Chinese'] });
  assert.deepEqual([few.options[0].name, few.options.length, few.without], ['Last Cafe', 3, []]);
});

test('restaurants: only real wishes count', () => {
  assert.deepEqual(wishesIn('North Indian, thoda shaant jagah'), ['North Indian', 'quiet']);
  assert.deepEqual(wishesIn('Chinese nahi, Italian chalega'), ['Italian']);
  assert.deepEqual(wishesIn('She is allergic to seafood. Anything else is fine'), []);
  assert.deepEqual(wishesIn('Bahar dinner karte hain'), []);
});

test('demo 2: her wishes order the list Madhav is shown', async () => {
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['priya'], anniversary: '2020-12-26', read: async () => pageText(LISTING) });
  w.fillIn();
  await pick(w, 'madhav', 'butler');
  await w.chat('priya', card(w, 'priya')!.sample!);
  await w.chat('priya', 'North Indian, thoda shaant jagah');
  await w.chat('madhav', 'example.com/list');
  assert.equal(card(w, 'madhav')!.options![0].name, 'Punjab Grill');
  assert.match(card(w, 'madhav')!.text, /I put North Indian first, as your wife asked\. The page doesn’t say anything about quiet/);
});
