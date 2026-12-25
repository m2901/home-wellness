import assert from 'node:assert/strict';
import { test } from 'node:test';
import { factsFrom, simpleBrain } from '../butler/brain.ts';
import { bySentence, createWording, inTheirLanguage, saysDanger, spokenIn, type Translate } from '../butler/languages.ts';
import { createWorld } from '../butler/world.ts';
import { findDangers } from '../src/conversation/emergency-words.ts';
import { createSarvamTranslate } from '../src/llm/sarvam.ts';
import { createSarvamStt, createSarvamTts } from '../src/voice/sarvam.ts';

const TODAY = '2026-12-25';
const DOCTOR = 'இன்னைக்கு டாக்டர்கிட்ட போனேன், நாளைக்கு ரிப்போர்ட் வரும்';
const ENGLISH: Record<string, string> = { [DOCTOR]: 'I went to the doctor today, the report will come tomorrow', 'சரி': 'Okay', 'நல்லா இருக்கேன்': 'I am good' };
/** Out: “ta:Hello”. In: from the list above. */
const pretend: Translate = async (text, _, to) => (to === 'en-IN' ? ENGLISH[text] ?? 'Something else entirely' : `${to.slice(0, 2)}:${text}`);

function setUp(translate: Translate | null = pretend) {
  const asked: string[] = [];
  const counted: Translate | null = translate && ((text, from, to) => { asked.push(`${to}|${text}`); return translate(text, from, to); });
  const w = createWorld({ today: TODAY, brain: () => simpleBrain, family: ['suresh'], translate: () => counted });
  const wording = createWording({ translate: () => counted, ready: () => {} });
  w.fillIn();
  /** What a phone shows once every translation has arrived. */
  const phone = async (who: string) => {
    inTheirLanguage(w.view(who), wording);
    await new Promise((go) => setTimeout(go, 5));
    return inTheirLanguage(w.view(who), wording);
  };
  const card = (who: string) => w.view(who).feed.findLast((i) => i.choices && !i.picked)!;
  const ask = async () => { const c = card('madhav'); assert.equal(c.kindOfCard, 'checkin'); await w.act('madhav', c.id, 'yes'); };
  return { w, wording, phone, card, ask, asked };
}

test('a Tamil father and an English son each read their own language, with the original kept', async () => {
  const { w, phone, card, ask } = setUp();
  w.setLang('suresh', 'ta');
  await ask();
  const question = (await phone('suresh')).feed.at(-1)!;
  assert.match(question.text, /^ta:Madhav is asking about your day/);
  assert.equal(question.locale, 'ta-IN');
  assert.match(question.choices![0].label, /^ta:Call Madhav/);
  assert.equal(question.choices!.find((c) => c.id === 'voice')!.label, 'Voice note');

  await w.act('suresh', card('suresh').id, 'message', { text: DOCTOR });
  assert.equal((await phone('suresh')).feed.find((i) => i.from === 'me')!.text, DOCTOR);
  const got = (await phone('madhav')).feed.find((i) => i.from === 'suresh')!;
  assert.equal(got.text, ENGLISH[DOCTOR]);
  assert.equal(got.original, DOCTOR);
  // The usual rules understood it, and the note quotes what he really wrote.
  const report = w.view('madhav').memories.find((m) => m.due === '2026-12-26');
  assert.match(report!.text, /report/i);
  assert.equal(report!.source, DOCTOR);
});

test('a message to someone who reads Tamil is translated, with the exact words below it', async () => {
  const { w, phone, card } = setUp();
  w.setLang('suresh', 'ta');
  w.contact('madhav', 'suresh');
  await w.act('madhav', card('madhav').id, 'message', { text: 'Happy new year Papa' });
  const got = (await phone('suresh')).feed.find((i) => i.from === 'madhav')!;
  assert.deepEqual([got.text, got.original], ['ta:Happy new year Papa', 'Happy new year Papa']);
});

test('danger in Tamil raises the alarm even if the translation is wrong or down', async () => {
  const down: Translate = async () => { throw new Error('down'); };
  for (const translate of [pretend, down]) {
    const { w, phone, card, ask } = setUp(translate);
    w.setLang('suresh', 'ta');
    await ask();
    await w.act('suresh', card('suresh').id, 'message', { text: 'எனக்கு நெஞ்சு வலிக்குது' });
    for (const who of ['madhav', 'suresh']) assert.ok((await phone(who)).feed.some((i) => i.urgent), who);
  }
});

test('an emergency card is shown at once, and other cards wait for their translation', async () => {
  const { w, wording, card, ask } = setUp(async (text, _, to) => (to === 'en-IN' ? text : new Promise(() => {})));
  w.setLang('suresh', 'ta');
  await ask();
  const before = inTheirLanguage(w.view('suresh'), wording);
  assert.ok(before.thinking && !before.feed.some((i) => i.kindOfCard === 'reply'));
  await w.act('suresh', card('suresh').id, 'message', { text: 'நெஞ்சு வலி' });
  assert.ok(inTheirLanguage(w.view('suresh'), wording).feed.some((i) => i.urgent && /112/.test(i.text)));
});

test('plain danger words in each language', () => {
  for (const text of ['நெஞ்சு வலிக்குது', 'மூச்சு விட முடியல', 'আমার বুকে ব্যথা করছে', 'পড়ে গেছি', 'পড়ে গেছি'.normalize('NFD'), 'শ্বাস নিতে পারছি না', 'माझ्या छातीत दुखतंय', 'आई पडली', 'ఛాతీ నొప్పి గా ఉంది', 'ఊపిరి ఆడటం లేదు', 'గుండెల్లో నొప్పి',
    'મને છાતીમાં દુખાવો થાય છે', 'મમ્મી પડી ગયા', 'ನನಗೆ ಎದೆ ನೋವು', 'ಉಸಿರಾಡೋಕೆ ಆಗ್ತಿಲ್ಲ', 'എനിക്ക് നെഞ്ചുവേദന', 'നെഞ്ചില്\u200d വേദന', 'ശ്വാസം മുട്ടുന്നു', 'ਮੇਰੀ ਛਾਤੀ ਵਿੱਚ ਦਰਦ ਹੈ', 'ਸਾਹ ਨਹੀਂ ਆ ਰਿਹਾ', 'ਖੂਨ ਨਿਕਲ ਰਿਹਾ', 'ମୋ ଛାତିରେ ଯନ୍ତ୍ରଣା', 'ନିଶ୍ୱାସ ନେଇ ପାରୁନି',
    'ನನಗೆ ಎದೆಯ ಭಾಗದಲ್ಲಿ ನೋವು ಇದೆ', 'ಅಪ್ಪ ಪ್ರಜ್ಞಾಹೀನರಾಗಿದ್ದಾರೆ', 'ശ്വസിക്കാൻ സാധിക്കുന്നില്ല', 'ഞാൻ വീണുപോയി', 'അച്ഛന് ബോധമില്ല', 'ମୁଁ ନିଃଶ୍ୱାସ ପ୍ରଶ୍ୱାସ ନେଇପାରୁନାହିଁ']) assert.ok(saysDanger(text), text);
  for (const text of [DOCTOR, 'আজ ভালো আছি', 'आज जेवण छान झालं', 'ఈ రోజు బాగుంది', 'মনে পড়ে গেছে', 'મને ખબર પડી ગઈ', 'આજે મજા આવી', 'ಇಂದು ಚೆನ್ನಾಗಿತ್ತು', 'ഇന്ന് സുഖമാണ്', 'ਅੱਜ ਠੀਕ ਹਾਂ', 'ଆଜି ଭଲ ଅଛି', 'आज का दिन अच्छा रहा']) assert.ok(!saysDanger(text), text);
  for (const text of ['I fell down', 'I have chest pain', 'I can’t breathe', 'My leg is bleeding', 'Blood is coming out']) assert.ok(findDangers(text).length, text);
  for (const text of ['I fell asleep early', 'The blood test report is coming tomorrow']) assert.deepEqual(findDangers(text), []);
});

test('rules read the English that translations come back as', () => {
  assert.ok(factsFrom('Today I went to the doctor, blood test has been done, the report will come tomorrow', 'day', TODAY).some((f) => f.due?.day === '2026-12-26' && /report/i.test(f.en)));
  assert.ok(factsFrom('The doctor said that an operation is needed, and that we should look for a good hospital', 'day', TODAY).some((f) => f.todo));
});

test('every sentence is paid for once, and failures show the original', async () => {
  const { w, phone, asked } = setUp();
  w.setLang('suresh', 'bn');
  await phone('suresh');
  const n = asked.length;
  assert.ok(n > 0);
  await phone('suresh');
  assert.equal(asked.length, n);
  assert.equal(new Set(asked).size, n);

  const broken = setUp(async () => { throw new Error('down'); });
  broken.w.setLang('suresh', 'bn');
  const feed = (await broken.phone('suresh')).feed;
  assert.equal(feed.length, broken.w.view('suresh').feed.length);
  assert.equal(feed[0].text, broken.w.view('suresh').feed[0].text);
});

test('regional languages need the translator; English and Hinglish never use it', async () => {
  const off = setUp(null);
  assert.throws(() => off.w.setLang('suresh', 'ta'), /Sarvam/);
  const { w, phone, card, ask, asked } = setUp();
  await ask();
  await w.act('suresh', card('suresh').id, 'message', { text: 'sab theek hai' });
  await phone('suresh'); await phone('madhav');
  assert.deepEqual(asked, []);
});

test('options keep their names, on screen and aloud', async () => {
  const { wording } = setUp();
  const item = { id: '1', day: TODAY, from: 'butler', kind: 'voice' as const, text: 'Which one?', options: [{ name: 'Apollo Hospital', detail: '' }, { name: 'Max Saket', detail: '' }] };
  assert.deepEqual(await spokenIn(item, 'te', wording), { text: 'te:Which one? 1: Apollo Hospital. 2: Max Saket.', code: 'te-IN', voice: 'sravani_te_companion', model: undefined });
  assert.equal((await spokenIn(item, 'pa', wording))!.model, 'bulbul:v3');
  assert.equal(await spokenIn(item, 'hi', wording), null);
});

test('requests to Sarvam name the language, and a busy reply is tried once more', async () => {
  const sent: { url: string; body: any }[] = [];
  let busy = true;
  const fake = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(init.body as string) });
    if (url.endsWith('/translate') && busy) { busy = false; return new Response('{}', { status: 503 }); }
    return Response.json({ translated_text: ' வணக்கம் ', transcript: 'x', audios: ['eA=='] });
  }) as typeof fetch;
  const o = { apiKey: 'k', fetch: fake };
  assert.equal(await createSarvamTranslate(o)('Hello', 'en-IN', 'ta-IN'), 'வணக்கம்');
  assert.equal(sent.length, 2);
  assert.deepEqual([sent[1].url, sent[1].body.target_language_code], ['https://api.sarvam.ai/translate', 'ta-IN']);
  await createSarvamStt(o).transcribe({ data: new Uint8Array([1]), mimeType: 'audio/webm' }, 'ta-IN');
  assert.equal(sent[2].body.language_code, 'ta-IN');
  await createSarvamTts({ ...o, speaker: 'mine' }).speak('வணக்கம்', { language: 'ta-IN', speaker: 'nila_ta_customer' });
  assert.deepEqual([sent[3].body.language_code, sent[3].body.speaker], ['ta-IN', 'nila_ta_customer']);
});

test('replies go into English one sentence at a time, so sentences are not blended', async () => {
  const asked: string[] = [];
  const one = bySentence(async (text) => { asked.push(text); return ` <${text}> `; });
  assert.equal(await one('இன்னைக்கு doctor கிட்ட போனேன். நாளைக்கு report வரும். அவ்வளவுதான்.', 'ta-IN', 'en-IN'), '<இன்னைக்கு doctor கிட்ட போனேன்.> <நாளைக்கு report வரும்.> <அவ்வளவுதான்.>');
  asked.length = 0;
  await one('Dr. Rao आज भेटले', 'mr-IN', 'en-IN');
  await one('One here. Two here.', 'en-IN', 'ta-IN');
  await one('abcd. '.repeat(9), 'ta-IN', 'en-IN');
  assert.equal(asked.length, 3);
  await assert.rejects(bySentence(async (text) => { if (/two/.test(text)) throw new Error('down'); return text; })('Part one. Part two.', 'ta-IN', 'en-IN'));
});
