/**
 * The butler demo: two phones on one page. Everything stays in memory. On your own
 * computer only you can open it. On Render each visitor gets a private room, and paid requests are limited. With a Sarvam key it uses Sarvam; the switches on the page,
 * or BUTLER_FREE=1, turn that off.
 */
import { createHash, randomUUID } from 'node:crypto';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie } from 'hono/cookie';
import { LlmError } from '../src/llm/llm.ts';
import { createSarvamEmbed, createSarvamLlm, createSarvamThink, createSarvamTranslate, createSarvamYesNo } from '../src/llm/sarvam.ts';
import { createSarvamDocs, DOC_TYPES } from '../src/llm/sarvam-docs.ts';
import { createSarvamStt, createSarvamTts } from '../src/voice/sarvam.ts';
import type { Audio } from '../src/voice/voice.ts';
import { sarvamBrain, simpleBrain } from './brain.ts';
import { addDays, REPEATS } from './dates.ts';
import { CannotRead, pageText, readPage, type Page } from './fetch-page.ts';
import { createGuests } from './guests.ts';
import { bySentence, createWording, inTheirLanguage, isRegional, REGIONAL, spokenIn, type Translate } from './languages.ts';
import { createBudget, createRooms, NO_LIMITS, trim } from './limits.ts';
import { FIELDS, GROUPS, LABELS, VaultProblem } from './vault.ts';
import { createWorld, Problem, RELATIONS, type Source } from './world.ts';

const { SARVAM_API_KEY, SARVAM_SPEAKER, BUTLER_FREE } = process.env;
/** The public address, such as aarohi.onrender.com. Render sets it. Without one, only this computer can connect. */
const PUBLIC = process.env.BUTLER_HOST || process.env.RENDER_EXTERNAL_HOSTNAME || '';
const PORT = Number(process.env.BUTLER_PORT ?? (PUBLIC ? process.env.PORT : undefined) ?? 4300);
const HOSTS = PUBLIC ? [PUBLIC] : [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const ORIGINS = HOSTS.map((h) => `${PUBLIC ? 'https' : 'http'}://${h}`);
const limit = (name: string, usual: number) => { const n = Number(process.env[name] || usual); return Number.isFinite(n) && n >= 0 ? n : usual; };
const localToday = () => new Date().toLocaleDateString('en-CA');
const budget = createBudget(PUBLIC ? { visitor: limit('VISITOR_LIMIT', 200), day: limit('DAILY_LIMIT', 2000), visitorFiles: 3, dayFiles: limit('DAILY_FILES', 40) } : NO_LIMITS, () => localToday());
/** Uploads and recordings of all visitors together. */
const MAX_STORED = 150 * 1024 * 1024;
let stored = 0;
const MAX_AUDIO = 5 * 1024 * 1024;
const MAX_FILE = 10 * 1024 * 1024;
const DEMOS: Record<string, { title: string; family: string[]; relations: string[]; /** Anniversary tomorrow, so there is something to plan. */ anniversary?: true; /** Who speaks another language when setup is skipped. */ speaks?: [string, string] }> = {
  1: { title: 'Papa and Mummy', family: ['suresh', 'seema'], relations: ['Father', 'Mother'] },
  2: { title: 'Husband and wife', family: ['priya'], relations: ['Wife'], anniversary: true },
  3: { title: 'A friend’s birthday', family: ['rohit'], relations: ['Friend'], speaks: ['rohit', 'pa'] },
};
const key = { apiKey: SARVAM_API_KEY ?? '' };
/** Shared by all visitors, so the same sentence or file is never paid for twice. Only someone with the same words or file gets a match. */
const spoken = new Map<string, Promise<Audio>>();
const documents = new Map<string, Promise<string>>();
const translated = new Map<string, string | null>();
const LIMIT = 'This demo has used up its Sarvam requests for now.';

const guests = createGuests();
/** Paths that take JSON, where "as" says whose phone it is. */
const TYPED = /^\/api\/(do\/[^/]+|draft-track|vault-draft)$/;

/** Everything one visitor sees. Only someone they send a link to can reach it, and only as themselves. */
function openRoom(roomId: string) {
const away = () => guests.away(roomId);
const purse = budget.visitor();
let links = 0;
/** Counted before every paid request. */
const spend = (kind: 'mind' | 'voice') => { if (!purse.spend()) throw new LlmError('The limit is reached', { retryable: false }); calls[kind]++; };
const failed = (why: unknown) => { calls.failed++; console.error('Sarvam:', why instanceof LlmError ? why.message : (why as Error)?.name); };
let demo = '1';
const relations = () => Object.fromEntries(Object.entries(RELATIONS).filter(([name]) => DEMOS[demo].relations.includes(name)));

const on = !!SARVAM_API_KEY && !BUTLER_FREE;
const use = { mind: on, voice: on };
const calls = { mind: 0, failed: 0, voice: 0 };
const minded = () => use.mind && purse.left();
const voiced = () => use.voice && purse.left();
const smart = SARVAM_API_KEY ? sarvamBrain({
  llm: createSarvamLlm(key), talk: createSarvamLlm({ ...key, model: 'sarvam-105b-conversations' }), yesNo: createSarvamYesNo(key), embed: createSarvamEmbed(key), onCall: () => spend('mind'), onFail: failed,
}) : null;
const think = SARVAM_API_KEY ? createSarvamThink({ ...key, onCall: () => spend('mind'), onFail: failed }) : null;
const sarvamTranslate = SARVAM_API_KEY ? createSarvamTranslate(key) : null;
const translate: Translate | null = sarvamTranslate && bySentence(async (...x) => {
  spend('mind');
  try { return await sarvamTranslate(...x); } catch (why) { failed(why); throw why; }
});
const translating = () => (minded() ? translate : null);
const wording = createWording({ known: translated, translate: translating, ready: () => changed() });
const stt = SARVAM_API_KEY ? createSarvamStt({ apiKey: SARVAM_API_KEY }) : null;
const tts = SARVAM_API_KEY ? createSarvamTts({ apiKey: SARVAM_API_KEY, speaker: SARVAM_SPEAKER }) : null;

const docs = SARVAM_API_KEY ? createSarvamDocs({ apiKey: SARVAM_API_KEY }) : null;
const files = new Map<string, { data: Uint8Array; name: string; mimeType: string; by: string }>();
/** Forgets a file that nothing points to any more. */
const tidy = (id: unknown) => { if (typeof id === 'string' && !world.usesFile(id)) discard(files, id); };
const ownFile = (who: string, id: unknown) => {
  const file = files.get(String(id));
  if (!file || file.by !== who) throw new Problem('That file is gone. Please add it again.');
  return { id: String(id), name: file.name };
};
async function read(source: Source): Promise<Page> {
  if (source.url) {
    if (PUBLIC && ++links > 20) throw new CannotRead('That’s enough links for one visit. Try a screenshot instead.');
    return readPage(source.url);
  }
  const file = files.get(source.file?.id ?? '');
  if (!file) throw new CannotRead('That file is gone. Please add it again.');
  if (file.mimeType === 'text/plain') return { title: file.name, text: new TextDecoder().decode(file.data).slice(0, 60_000) };
  if (!docs || !minded()) throw new CannotRead('Reading files needs Sarvam. Switch on “Understanding”, or paste a link.');
  const hash = createHash('sha256').update(file.data).digest('hex');
  if (!documents.has(hash)) {
    if (!purse.spendFile()) throw new CannotRead('This demo has read enough files for now. Paste a link instead.');
    calls.mind++;
    trim(documents, 100);
    const work = docs(file);
    documents.set(hash, work);
    work.catch(() => documents.delete(hash));
  }
  let text;
  try {
    text = await documents.get(hash)!;
  } catch (why) {
    failed(why);
    throw new CannotRead('Sarvam couldn’t read that file. Try a clearer photo, or a PDF of up to 20 pages.');
  }
  // Tables come back as HTML.
  text = pageText(text.replace(/\n/g, '<br>')).text;
  if (!text) throw new CannotRead('I couldn’t find any words in that file. Try a clearer photo.');
  return { title: file.name, text };
}

const newWorld = () => createWorld({ failures: () => (minded() ? calls.failed : null), goals: true, translate: translating, family: DEMOS[demo].family, anniversary: DEMOS[demo].anniversary && `2020-${addDays(localToday(), 1).slice(5)}`, read, think: () => (minded() ? think : null), changed: () => changed(), today: localToday(), brain: () => (minded() && smart ? smart : simpleBrain) });
let world = newWorld();
const recordings = new Map<string, Audio>();
/** Makes room for an upload, or refuses it. */
const store = (map: Map<string, { data: Uint8Array }>, id: string, item: { data: Uint8Array }, most: number) => {
  while (PUBLIC && map.size >= most) discard(map, map.keys().next().value!);
  if (PUBLIC && stored + item.data.length > MAX_STORED) throw new Problem('The demo is very busy. Please try again in a few minutes.');
  stored += item.data.length;
  map.set(id, item);
};
const discard = (map: Map<string, { data: Uint8Array }>, id: string) => { stored -= map.get(id)?.data.length ?? 0; map.delete(id); };
const empty = () => { for (const map of [recordings, files]) for (const id of [...map.keys()]) discard(map, id); };

const listeners = new Set<() => void>();
const changed = () => { for (const tell of listeners) tell(); };

const app = new Hono<{ Bindings: { /** Set for someone on their own phone. They can only be themselves. */ guest?: string } }>();
app.onError((err, c) => {
  if (err instanceof Problem || err instanceof VaultProblem || err instanceof CannotRead) return c.json({ error: err.message }, 400);
  console.error(err);
  return c.json({ error: 'Something went wrong. Please try again.' }, 500);
});

// Whoever has their own phone can't be seen or played from the page that invited them.
app.use('/api/*', async (c, next) => {
  if (!c.env.guest) {
    const as = TYPED.test(c.req.path) ? (await c.req.json<Body>().catch(() => null))?.as : c.req.query('as');
    if (away().includes(String(as ?? ''))) throw new Problem('They’re using their own phone now.');
  }
  await next();
});
app.get('/api/state', (c) => c.json({
  ...world.overview(), away: c.env.guest ? [] : away(), views: Object.fromEntries((c.req.query('for') ?? '').split(',').filter((id) => world.knows(id) && (c.env.guest ? id === c.env.guest : !away().includes(id))).map((id) => [id, inTheirLanguage(world.view(id), wording)])),
  vaultGroups: GROUPS, vaultLabels: LABELS, relations: relations(), demo, demos: Object.fromEntries(Object.entries(DEMOS).map(([id, d]) => [id, d.title])), fileTypes: Object.keys(DOC_TYPES).concat('txt').map((t) => `.${t}`).join(','), repeats: REPEATS, use: { mind: minded(), voice: voiced() }, calls, available: !!smart && purse.left(), limited: !!smart && !purse.left(), public: !!PUBLIC,
  ...(c.env.guest ? { guest: true, people: [], demos: {}, story: [], relations: {}, focus: null } : {}),
  languages: { en: 'English', hi: 'Hinglish', ...(minded() ? Object.fromEntries(Object.entries(REGIONAL).map(([id, l]) => [id, l.name])) : {}) },
}));
app.get('/api/changes', () => {
  let tell: () => void;
  let alive: ReturnType<typeof setInterval>;
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(stream) {
      tell = () => { try { stream.enqueue(encoder.encode('data: changed\n\n')); } catch { listeners.delete(tell); } };
      listeners.add(tell);
      // Keeps the connection open through Render, and notices when it has gone.
      alive = setInterval(() => { try { stream.enqueue(encoder.encode(': still here\n\n')); } catch { clearInterval(alive); listeners.delete(tell); } }, 25_000);
      tell();
    },
    cancel() { clearInterval(alive); listeners.delete(tell); },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
});

type Body = Record<string, unknown>;
const actions: Record<string, (who: string, b: Body) => unknown> = {
  login: (_, b) => world.login(b.phone, b.code, b.name),
  createHome: (who, b) => world.createHome(who, b.name),
  invite: (who, b) => {
    if (!Object.hasOwn(relations(), String(b.type))) throw new Problem('Choose how you’re related.');
    return world.invite(who, b.home, b.to, b.type);
  },
  respond: (who, b) => world.respond(who, b.home, b.accept),
  act: (who, b) => world.act(who, String(b.item), String(b.choice), b),
  chat: (who, b) => world.chat(who, b.text, typeof b.audio === 'string' ? b.audio : undefined),
  attach: (who, b) => {
    const id = String(b.file ?? '');
    if (b.file && !files.has(id)) throw new Problem('That file is gone. Please add it again.');
    if (!b.file && !b.url) throw new Problem('Paste a link or choose a file.');
    return world.attach(who, b.file ? { file: { id, name: files.get(id)!.name } } : { url: String(b.url).trim().slice(0, 2000) }, typeof b.text === 'string' ? b.text : '');
  },
  vaultSave: (who, b) => world.vaultSave(who, b, b.file && !b.id ? ownFile(who, b.file) : null),
  vaultRemove: (who, b) => {
    const file = world.view(who).vault.entries.find((e) => e.id === b.id)?.file;
    world.vaultRemove(who, b.id);
    if (file) tidy(file.id);
  },
  /** A document that was read but not saved. */
  vaultDrop: (who, b) => tidy(ownFile(who, b.file).id),
  vaultSummary: () => world.vaultSummary(),
  vaultShare: (who, b) => world.vaultShare(who, b.to, b.groups, b.files),
  vaultRevoke: (who, b) => world.vaultRevoke(who, b.to),
  vaultOpen: (who, b) => world.vaultOpen(who, b.owner),
  vaultClose: (who, b) => world.vaultClose(who, b.owner),
  call: (who, b) => world.call(who, String(b.do)),
  contact: (who, b) => world.contact(who, String(b.to)),
  details: (who, b) => world.saveDetails(who, b),
  moveReminder: (who, b) => world.moveReminder(who, b.id, b.date),
  finishTodo: (who, b) => world.finishTodo(who, b.id),
  addTrack: async (who, b) => world.addTrack(who, { ...b, name: await world.english(who, b.name), question: await world.english(who, b.question) }),
  removeTrack: (who, b) => world.removeTrack(who, b.id),
  forget: (who, b) => world.forget(who, b.id),
  goal: (who, b) => world.setGoal(who, b.to, b.target),
  lang: (who, b) => { wording.retry(); world.setLang(who, b.lang); },
  next: (who) => world.whatsNext(who),
  stopTask: (who) => world.stopTask(who),
  nextDay: () => world.nextDay(),
  fillIn: () => {
    const { speaks } = DEMOS[demo];
    if (speaks && translating()) world.setLang(...speaks);
    world.fillIn();
  },
  demo: (_, b) => {
    if (!Object.hasOwn(DEMOS, String(b.demo))) throw new Problem('That demo isn’t ready yet.');
    demo = String(b.demo);
    actions.reset('', {});
  },
  reset: () => { guests.end(roomId); world.stopAll(); world = newWorld(); empty(); },
  use: (_, b) => {
    if (typeof b.mind === 'boolean') use.mind = b.mind && !!smart;
    if (typeof b.voice === 'boolean') use.voice = b.voice && !!stt;
  },
};
app.post('/api/do/:action', async (c) => {
  const action = c.req.param('action');
  if (!Object.hasOwn(actions, action)) return c.json({ error: 'Unknown action.' }, 404);
  const body = await c.req.json<Body>();
  const work = actions[action](String(body.as ?? ''), body);
  changed(); // Shows the sent message, and "thinking", before a slow reply is ready.
  try {
    await work;
  } finally {
    changed();
  }
  return c.json({ ok: true });
});

/** A private link for someone's own phone. The page adds its own address in front. */
app.post('/api/guest-link', async (c) => {
  const b = await c.req.json<Body>();
  if (c.env.guest) return c.notFound();
  if (away().includes(String(b.to))) throw new Problem('They’re already on their own phone. Press Start over to begin again.');
  const to = world.beforeGuest('madhav', b.to, b.mine, b.theirs);
  world.setLang(to, b.lang);
  changed();
  return c.json({ token: guests.link(roomId, to) });
});
app.post('/api/draft-track', async (c) => {
  const body = await c.req.json<Body>();
  const who = String(body.as ?? '');
  return c.json(world.draft(who, await world.english(who, body.text)));
});

/** Reads a paper or a spoken note into a record to check. Saves nothing. */
app.post('/api/vault-draft', async (c) => {
  const body = await c.req.json<Body>();
  const who = String(body.as ?? '');
  try {
    if (body.file) {
      const file = ownFile(who, body.file);
      const page = await read({ file });
      return c.json(await world.vaultDraft(who, { text: page.text, title: file.name }));
    }
    const text = String(await world.english(who, typeof body.text === 'string' ? body.text.trim().slice(0, 1000) : ''));
    if (!text) throw new Problem('I couldn’t make out any words. Type them instead.');
    return c.json(await world.vaultDraft(who, { text, title: '' }));
  } finally {
    changed();
  }
});
app.post('/api/audio', async (c) => {
  const data = new Uint8Array(await c.req.arrayBuffer());
  if (!data.length || data.length > MAX_AUDIO) throw new Problem('That recording is empty or too long.');
  const id = randomUUID();
  store(recordings, id, { data, mimeType: (c.req.header('content-type') ?? '').startsWith('audio/') ? c.req.header('content-type')! : 'audio/webm' } as Audio, 20);
  return c.json({ id });
});
app.get('/api/audio/:id', (c) => {
  const id = c.req.param('id');
  const audio = recordings.get(id);
  if (!audio || !world.ownsAudio(c.req.query('as') ?? '', id)) return c.notFound();
  return new Response(audio.data, { headers: { 'Content-Type': audio.mimeType } });
});
app.post('/api/file', async (c) => {
  const name = (c.req.query('name') ?? '').replace(/[\p{C}"\\/]/gu, '').slice(-100);
  const ending = name.split('.').pop()!.toLowerCase();
  const mimeType = ending === 'txt' ? 'text/plain' : Object.hasOwn(DOC_TYPES, ending) ? DOC_TYPES[ending] : null;
  if (!mimeType) throw new Problem('Choose a photo (JPG or PNG), a PDF, a Word file (.docx) or a text file.');
  const data = new Uint8Array(await c.req.arrayBuffer());
  if (!data.length || data.length > MAX_FILE) throw new Problem('That file is empty or bigger than 10 MB.');
  const id = randomUUID();
  store(files, id, { data, name, mimeType, by: c.req.query('as') ?? '' } as { data: Uint8Array }, 5);
  return c.json({ id });
});
app.get('/api/file/:id', (c) => {
  const id = c.req.param('id');
  const file = files.get(id);
  const who = c.req.query('as') ?? '';
  if (!file || !(world.ownsFile(who, id) || world.openVaultFile(who, id))) return c.notFound();
  changed();
  return new Response(new Uint8Array(file.data), { headers: { 'Content-Type': file.mimeType, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` } });
});
app.post('/api/transcribe/:id', async (c) => {
  const audio = recordings.get(c.req.param('id'));
  if (!voiced() || !stt) throw new Problem(purse.left() ? 'The Sarvam voice is switched off.' : LIMIT);
  if (!audio) return c.notFound();
  const who = c.req.query('as') ?? '';
  const lang = world.knows(who) ? world.lang(who) : 'hi';
  spend('voice');
  try {
    const text = await stt.transcribe(audio, isRegional(lang) ? REGIONAL[lang].code : undefined);
    if (world.knows(who)) world.log(who, 'Listened to your voice note', ['Saaras']);
    return c.json({ text });
  } catch {
    throw new Problem('Sarvam couldn’t hear that. Type the words instead.');
  } finally {
    changed();
  }
});
/** Only text the butler already sent to this phone can be spoken, never free text. */
app.get('/api/speak/:item', async (c) => {
  const who = c.req.query('as') ?? '';
  const item = world.item(who, c.req.param('item'));
  if (!tts || (!voiced() && !use.voice) || item?.from !== 'butler') return c.notFound();
  const theirs = await spokenIn(item, world.lang(who), wording);
  const text = (theirs?.text ?? item.speech ?? item.text).slice(0, 500);
  const key = `${theirs?.code ?? ''}|${text}`;
  if (!spoken.has(key)) {
    if (!voiced()) return c.notFound();
    spend('voice');
    trim(spoken, 400);
    changed();
    const audio = tts.speak(text, theirs ? { language: theirs.code, speaker: theirs.voice, model: theirs.model } : undefined);
    spoken.set(key, audio);
    audio.then(() => world.log(who, 'Read a message aloud', ['Bulbul']), () => {});
    audio.catch(() => spoken.delete(key));
  }
  try {
    const audio = await spoken.get(key)!;
    return new Response(audio.data, { headers: { 'Content-Type': audio.mimeType } });
  } catch {
    return c.json({ error: 'Sarvam couldn’t speak.' }, 502);
  }
});

/** What someone reads before joining, in the language that was picked for them. */
async function welcome(who: string) {
  const [by, name, lang] = [world.names('madhav'), world.names(who), world.lang(who)];
  const [en, hi] = [
    [`${name}, ${by} invites you`, `I’m Aarohi, an assistant for your family. I ask how you are and take your answer to ${by}.`, `${by} gets what you send and its main points, including about your health. ${by} can’t see the rest of your side.`, 'Your messages and recordings are sent to a company named Sarvam, which turns them into text and finds the meaning. This is a demo: it is forgotten after 2 hours without use, so please don’t share private details. In an emergency, call 112.', 'Join'],
    [`${name}, ${by} ne aapko bulaya hai`, `Main Aarohi hoon, aapke parivaar ki assistant. Main aapka haal poochkar ${by} tak pahunchati hoon.`, `Aap jo bhejenge aur uski zaroori baatein, sehat ki bhi, ${by} ko milengi. Baaki aapki taraf ka kuch ${by} nahi dekh sakte.`, 'Aap jo likhte ya bolte hain, use samajhne ke liye Sarvam ko bheja jaata hai. Yeh ek demo hai: 2 ghante istemaal na ho toh sab mit jaata hai, isliye niji jaankari na dein. Emergency mein 112 par call karein.', 'Shuru karein'],
  ];
  const said = isRegional(lang) ? await Promise.all(en.map(async (x) => (await wording.get(x, lang)) ?? x)) : lang === 'hi' ? hi : en;
  return { title: said[0], lines: said.slice(1, 4), join: said[4] };
}

return { app, changed, welcome, joined: (who: string) => { world.guestJoined(who); changed(); }, close: () => { world.stopAll(); empty(); listeners.clear(); } };
}

const rooms = createRooms({ max: PUBLIC ? 150 : 1, idleMs: PUBLIC ? 2 * 3600_000 : Infinity, replaceMs: 10 * 60_000, now: Date.now, open: openRoom, close: (room, id) => { guests.end(id); room.close(); } });
const COOKIE = 'aarohi';
const VISITOR = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

const app = new Hono();
app.get('/healthz', (c) => c.text('ok'));
app.use(async (c, next) => {
  // Stops other websites open in the browser from using this server.
  const origin = c.req.header('origin');
  if (!HOSTS.includes(c.req.header('host') ?? '') || (origin && !ORIGINS.includes(origin))) return c.text('Forbidden', 403);
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
});
const upTo = (maxSize: number, error: string) => bodyLimit({ maxSize, onError: (c) => c.json({ error }, 413) });
for (const at of ['', '/guest']) {
  app.use(`${at}/api/file`, upTo(MAX_FILE, 'That file is too big. The limit is 10 MB.'));
  app.use(`${at}/api/audio`, upTo(MAX_AUDIO, 'That recording is too long.'));
  app.use(`${at}/api/do/*`, upTo(100_000, 'That is too long.'));
  app.use(`${at}/api/draft-track`, upTo(100_000, 'That is too long.'));
  app.use(`${at}/api/vault-draft`, upTo(100_000, 'That is too long.'));
  app.use(`${at}/api/guest-link`, upTo(10_000, 'That is too long.'));
}
app.use('/guest/api/look', upTo(1000, 'That is too long.'));
app.use('/guest/api/join', upTo(1000, 'That is too long.'));
app.all('/api/*', (c) => {
  const id = PUBLIC ? getCookie(c, COOKIE) ?? '' : '00000000-0000-0000-0000-000000000000';
  if (!VISITOR.test(id)) return c.json({ error: 'Please allow cookies and refresh the page. They keep your demo separate from others.' }, 400);
  const room = rooms.get(id);
  if (!room) return c.json({ error: 'The demo is full right now. Please try again in a few minutes.' }, 503);
  return room.app.fetch(c.req.raw, {});
});

// Someone in the family, on their own phone. Their cookie only works under /guest, so it can't mix with a visitor's own room.
const GUEST_COOKIE = 'aarohi_guest';
const GUEST_MAY = new Set(['respond', 'act', 'chat', 'attach', 'vaultSave', 'vaultRemove', 'vaultDrop', 'vaultSummary', 'vaultShare', 'vaultRevoke', 'vaultOpen', 'vaultClose', 'call', 'contact', 'details', 'moveReminder', 'finishTodo', 'addTrack', 'removeTrack', 'forget', 'goal', 'lang', 'next', 'stopTask']);
const GUEST_PATHS = /^\/api\/(state|changes|draft-track|vault-draft|audio|audio\/[^/]+|file|file\/[^/]+|transcribe\/[^/]+|speak\/[^/]+)$/;
const ENDED = 'This link has ended. Please ask for a new one.';
const linkOf = async (c: Context) => {
  const token = (await c.req.json<{ token?: unknown }>().catch(() => null))?.token;
  const link = typeof token === 'string' ? guests.look(token) : null;
  const room = link && rooms.peek(link.room);
  return link && room ? { token: token as string, link, room } : null;
};
app.post('/guest/api/look', async (c) => {
  const found = await linkOf(c);
  if (!found) return c.json({ error: ENDED }, 404);
  if (found.link.session) return found.link.session === getCookie(c, GUEST_COOKIE) ? c.json({ joined: true }) : c.json({ error: 'This link has already been used on another phone.' }, 403);
  return c.json(await found.room.welcome(found.link.person));
});
app.post('/guest/api/join', async (c) => {
  const found = await linkOf(c);
  const session = found && guests.join(found.token);
  if (!found || !session) return c.json({ error: found ? 'This link has already been used on another phone.' : ENDED }, 403);
  setCookie(c, GUEST_COOKIE, session, { httpOnly: true, secure: !!PUBLIC, sameSite: 'Lax', path: '/guest', maxAge: 86_400 });
  found.room.joined(found.link.person);
  return c.json({ ok: true });
});
app.all('/guest/api/*', async (c) => {
  const guest = guests.who(getCookie(c, GUEST_COOKIE) ?? '');
  const room = guest && rooms.peek(guest.room);
  if (!guest || !room) return c.json({ error: ENDED }, 403);
  const url = new URL(c.req.url);
  url.pathname = c.req.path.slice('/guest'.length);
  const action = /^\/api\/do\/([^/]+)$/.exec(url.pathname)?.[1];
  if (action ? !GUEST_MAY.has(action) : !GUEST_PATHS.test(url.pathname)) return c.json({ error: 'Not found.' }, 404);
  // Whatever was asked for, it is as themselves.
  url.searchParams.set('as', guest.person);
  url.searchParams.set('for', guest.person);
  const headers = { 'Content-Type': c.req.header('content-type') ?? 'application/json' };
  let body: BodyInit | undefined;
  if (c.req.method === 'POST') {
    if (TYPED.test(url.pathname)) body = JSON.stringify({ ...await c.req.json<object>().catch(() => ({})), as: guest.person });
    else body = await c.req.arrayBuffer();
  }
  return room.app.fetch(new Request(url, { method: c.req.method, headers, body }), { guest: guest.person });
});
app.get('/guest', (c) => c.redirect('/guest/'));
app.get('/guest/', serveStatic({ path: new URL('web/index.html', import.meta.url).pathname }));
// The visitor's own room begins with the page itself.
app.use('/', async (c, next) => {
  if (PUBLIC && !VISITOR.test(getCookie(c, COOKIE) ?? '')) setCookie(c, COOKIE, randomUUID(), { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: 86_400 });
  await next();
});

const modules = new URL('../node_modules/', import.meta.url).pathname;
app.get('/lib/preact.js', serveStatic({ root: modules, rewriteRequestPath: () => 'htm/preact/standalone.module.js' }));
app.use('/fonts/*', serveStatic({ root: `${modules}@fontsource`, rewriteRequestPath: (p) => p.slice('/fonts'.length) }));
app.use(serveStatic({ root: new URL('web/', import.meta.url).pathname }));

serve({ fetch: app.fetch, port: PORT, hostname: PUBLIC ? '0.0.0.0' : '127.0.0.1' }, () => console.log(`Butler demo on ${PUBLIC ? `https://${PUBLIC}` : `http://localhost:${PORT}`}`));
