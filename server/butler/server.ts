/**
 * The butler demo: two phones on one page. Runs only on this computer, keeps
 * everything in memory. With a Sarvam key it uses Sarvam; the switches on the page,
 * or BUTLER_FREE=1, turn that off.
 */
import { createHash, randomUUID } from 'node:crypto';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { LlmError } from '../src/llm/llm.ts';
import { createSarvamEmbed, createSarvamLlm, createSarvamThink, createSarvamTranslate, createSarvamYesNo } from '../src/llm/sarvam.ts';
import { createSarvamDocs, DOC_TYPES } from '../src/llm/sarvam-docs.ts';
import { createSarvamStt, createSarvamTts } from '../src/voice/sarvam.ts';
import type { Audio } from '../src/voice/voice.ts';
import { sarvamBrain, simpleBrain } from './brain.ts';
import { addDays, REPEATS } from './dates.ts';
import { CannotRead, pageText, readPage, type Page } from './fetch-page.ts';
import { createWording, inTheirLanguage, isRegional, REGIONAL, spokenIn, type Translate } from './languages.ts';
import { FIELDS, GROUPS, LABELS, VaultProblem } from './vault.ts';
import { createWorld, Problem, RELATIONS, type Source } from './world.ts';

const { SARVAM_API_KEY, SARVAM_SPEAKER, BUTLER_FREE } = process.env;
const PORT = Number(process.env.BUTLER_PORT ?? 4300);
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const MAX_AUDIO = 5 * 1024 * 1024;
const MAX_FILE = 10 * 1024 * 1024;
const DEMOS: Record<string, { title: string; family: string[]; relations: string[]; /** Anniversary tomorrow, so there is something to plan. */ anniversary?: true; /** Who speaks another language when setup is skipped. */ speaks?: [string, string] }> = {
  1: { title: 'Papa and Mummy', family: ['suresh', 'seema'], relations: ['Father', 'Mother'] },
  2: { title: 'Husband and wife', family: ['priya'], relations: ['Wife'], anniversary: true },
  3: { title: 'A friend’s birthday', family: ['rohit'], relations: ['Friend'], speaks: ['rohit', 'pa'] },
};
let demo = '1';
const relations = () => Object.fromEntries(Object.entries(RELATIONS).filter(([name]) => DEMOS[demo].relations.includes(name)));

const on = !!SARVAM_API_KEY && !BUTLER_FREE;
const use = { mind: on, voice: on };
const calls = { mind: 0, failed: 0, voice: 0 };
const key = { apiKey: SARVAM_API_KEY ?? '' };
const smart = SARVAM_API_KEY ? sarvamBrain({
  llm: createSarvamLlm(key), talk: createSarvamLlm({ ...key, model: 'sarvam-105b-conversations' }), yesNo: createSarvamYesNo(key), embed: createSarvamEmbed(key), onCall: () => calls.mind++, onFail: (why) => {
    calls.failed++;
    // LlmError messages never hold what people said. Others might, so only their type is logged.
    console.error('Sarvam:', why instanceof LlmError ? why.message : (why as Error)?.name);
  },
}) : null;
const think = SARVAM_API_KEY ? createSarvamThink({ ...key, onCall: () => calls.mind++, onFail: (why) => { calls.failed++; console.error('Sarvam:', why instanceof LlmError ? why.message : (why as Error)?.name); } }) : null;
const sarvamTranslate = SARVAM_API_KEY ? createSarvamTranslate(key) : null;
const translate: Translate | null = sarvamTranslate && (async (...x) => {
  calls.mind++;
  try { return await sarvamTranslate(...x); } catch (why) {
    calls.failed++;
    console.error('Sarvam:', why instanceof LlmError ? why.message : (why as Error)?.name);
    throw why;
  }
});
const translating = () => (use.mind ? translate : null);
/** Kept across "Start over", so the same sentence is never paid for twice. */
const wording = createWording({ translate: translating, ready: () => changed() });
const stt = SARVAM_API_KEY ? createSarvamStt({ apiKey: SARVAM_API_KEY }) : null;
const tts = SARVAM_API_KEY ? createSarvamTts({ apiKey: SARVAM_API_KEY, speaker: SARVAM_SPEAKER }) : null;

const docs = SARVAM_API_KEY ? createSarvamDocs({ apiKey: SARVAM_API_KEY }) : null;
const files = new Map<string, { data: Uint8Array; name: string; mimeType: string; by: string }>();
/** Forgets a file that nothing points to any more. */
const tidy = (id: unknown) => { if (typeof id === 'string' && !world.usesFile(id)) files.delete(id); };
const ownFile = (who: string, id: unknown) => {
  const file = files.get(String(id));
  if (!file || file.by !== who) throw new Problem('That file is gone. Please add it again.');
  return { id: String(id), name: file.name };
};
/** By content, so the same file is never paid for twice. */
const documents = new Map<string, Promise<string>>();
async function read(source: Source): Promise<Page> {
  if (source.url) return readPage(source.url);
  const file = files.get(source.file?.id ?? '');
  if (!file) throw new CannotRead('That file is gone. Please add it again.');
  if (file.mimeType === 'text/plain') return { title: file.name, text: new TextDecoder().decode(file.data).slice(0, 60_000) };
  if (!docs || !use.mind) throw new CannotRead('Reading files needs Sarvam. Switch on “Understanding”, or paste a link.');
  const hash = createHash('sha256').update(file.data).digest('hex');
  if (!documents.has(hash)) {
    calls.mind++;
    const work = docs(file);
    documents.set(hash, work);
    work.catch(() => documents.delete(hash));
  }
  let text;
  try {
    text = await documents.get(hash)!;
  } catch (why) {
    calls.failed++;
    console.error('Sarvam:', why instanceof LlmError ? why.message : (why as Error)?.name);
    throw new CannotRead('Sarvam couldn’t read that file. Try a clearer photo, or a PDF of up to 20 pages.');
  }
  // Tables come back as HTML.
  text = pageText(text.replace(/\n/g, '<br>')).text;
  if (!text) throw new CannotRead('I couldn’t find any words in that file. Try a clearer photo.');
  return { title: file.name, text };
}

const localToday = () => new Date().toLocaleDateString('en-CA');
const newWorld = () => createWorld({ translate: translating, family: DEMOS[demo].family, anniversary: DEMOS[demo].anniversary && `2020-${addDays(localToday(), 1).slice(5)}`, read, think: () => (use.mind ? think : null), changed: () => changed(), today: localToday(), brain: () => (use.mind && smart ? smart : simpleBrain) });
let world = newWorld();
const recordings = new Map<string, Audio>();
/** Kept across "Start over", so the same sentence is never paid for twice. */
const spoken = new Map<string, Promise<Audio>>();

const listeners = new Set<() => void>();
const changed = () => { for (const tell of listeners) tell(); };

const app = new Hono();
app.use(async (c, next) => {
  // Stops other websites open in the browser from using this server.
  const origin = c.req.header('origin');
  if (!HOSTS.includes(c.req.header('host') ?? '') || (origin && !HOSTS.some((h) => origin === `http://${h}`))) return c.text('Forbidden', 403);
  if (Number(c.req.header('content-length') ?? 0) > (c.req.path === '/api/file' ? MAX_FILE : MAX_AUDIO)) return c.json({ error: c.req.path === '/api/file' ? 'That file is too big. The limit is 10 MB.' : 'That recording is too long.' }, 413);
  await next();
  c.header('Cache-Control', 'no-store');
});
app.onError((err, c) => {
  if (err instanceof Problem || err instanceof VaultProblem || err instanceof CannotRead) return c.json({ error: err.message }, 400);
  console.error(err);
  return c.json({ error: 'Something went wrong. Please try again.' }, 500);
});

app.get('/api/state', (c) => c.json({
  ...world.overview(), views: Object.fromEntries((c.req.query('for') ?? '').split(',').filter(world.knows).map((id) => [id, inTheirLanguage(world.view(id), wording)])),
  vaultGroups: GROUPS, vaultLabels: LABELS, relations: relations(), demo, demos: Object.fromEntries(Object.entries(DEMOS).map(([id, d]) => [id, d.title])), fileTypes: Object.keys(DOC_TYPES).concat('txt').map((t) => `.${t}`).join(','), repeats: REPEATS, use, calls, available: !!smart,
  languages: { en: 'English', hi: 'Hinglish', ...(use.mind ? Object.fromEntries(Object.entries(REGIONAL).map(([id, l]) => [id, l.name])) : {}) },
}));
app.get('/api/changes', () => {
  let tell: () => void;
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(stream) {
      tell = () => { try { stream.enqueue(encoder.encode('data: changed\n\n')); } catch { listeners.delete(tell); } };
      listeners.add(tell);
      tell();
    },
    cancel() { listeners.delete(tell); },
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
  reset: () => { world = newWorld(); recordings.clear(); files.clear(); },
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
  recordings.set(id, { data, mimeType: (c.req.header('content-type') ?? '').startsWith('audio/') ? c.req.header('content-type')! : 'audio/webm' });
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
  files.set(id, { data, name, mimeType, by: c.req.query('as') ?? '' });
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
  if (!use.voice || !stt) throw new Problem('The Sarvam voice is switched off.');
  if (!audio) return c.notFound();
  const who = c.req.query('as') ?? '';
  const lang = world.knows(who) ? world.lang(who) : 'hi';
  calls.voice++;
  try {
    return c.json({ text: await stt.transcribe(audio, isRegional(lang) ? REGIONAL[lang].code : undefined) });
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
  if (!use.voice || !tts || item?.from !== 'butler') return c.notFound();
  const theirs = await spokenIn(item, world.lang(who), wording);
  const text = (theirs?.text ?? item.speech ?? item.text).slice(0, 500);
  const key = `${theirs?.code ?? ''}|${text}`;
  if (!spoken.has(key)) {
    calls.voice++;
    changed();
    const audio = tts.speak(text, theirs ? { language: theirs.code, speaker: theirs.voice, model: theirs.model } : undefined);
    spoken.set(key, audio);
    audio.catch(() => spoken.delete(key));
  }
  try {
    const audio = await spoken.get(key)!;
    return new Response(audio.data, { headers: { 'Content-Type': audio.mimeType } });
  } catch {
    return c.json({ error: 'Sarvam couldn’t speak.' }, 502);
  }
});

const modules = new URL('../node_modules/', import.meta.url).pathname;
app.get('/lib/preact.js', serveStatic({ root: modules, rewriteRequestPath: () => 'htm/preact/standalone.module.js' }));
app.use('/fonts/*', serveStatic({ root: `${modules}@fontsource`, rewriteRequestPath: (p) => p.slice('/fonts'.length) }));
app.use(serveStatic({ root: new URL('web/', import.meta.url).pathname }));

serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () => console.log(`Butler demo on http://localhost:${PORT}`));
