/**
 * The butler demo: two phones on one page. Runs only on this computer, keeps
 * everything in memory, and uses no outside service until a switch is turned on.
 */
import { randomUUID } from 'node:crypto';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createGroq } from '../src/llm/groq.ts';
import { createSarvamStt, createSarvamTts } from '../src/voice/sarvam.ts';
import type { Audio } from '../src/voice/voice.ts';
import { simpleBrain, smartBrain } from './brain.ts';
import { REPEATS } from './dates.ts';
import { createWorld, Problem, RELATIONS } from './world.ts';

const { GROQ_API_KEY, GROQ_MODEL, SARVAM_API_KEY, SARVAM_SPEAKER } = process.env;
const PORT = Number(process.env.BUTLER_PORT ?? 4300);
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const MAX_AUDIO = 5 * 1024 * 1024;

const use = { groq: false, sarvam: false };
const calls = { groq: 0, groqFailed: 0, sarvam: 0 };
const smart = GROQ_API_KEY ? smartBrain(createGroq({ apiKey: GROQ_API_KEY, model: GROQ_MODEL }), () => calls.groq++, () => calls.groqFailed++) : null;
const stt = SARVAM_API_KEY ? createSarvamStt({ apiKey: SARVAM_API_KEY }) : null;
const tts = SARVAM_API_KEY ? createSarvamTts({ apiKey: SARVAM_API_KEY, speaker: SARVAM_SPEAKER }) : null;

const localToday = () => new Date().toLocaleDateString('en-CA');
const newWorld = () => createWorld({ today: localToday(), brain: () => (use.groq && smart ? smart : simpleBrain) });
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
  if (Number(c.req.header('content-length') ?? 0) > MAX_AUDIO) return c.json({ error: 'That recording is too long.' }, 413);
  await next();
  c.header('Cache-Control', 'no-store');
});
app.onError((err, c) => {
  if (err instanceof Problem) return c.json({ error: err.message }, 400);
  console.error(err);
  return c.json({ error: 'Something went wrong. Please try again.' }, 500);
});

app.get('/api/state', (c) => c.json({
  ...world.overview(), views: Object.fromEntries((c.req.query('for') ?? '').split(',').filter(Boolean).map((id) => [id, world.view(id)])),
  relations: RELATIONS, repeats: REPEATS, use, calls, available: { groq: !!smart, sarvam: !!stt },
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
  invite: (who, b) => world.invite(who, b.home, b.to, b.type),
  respond: (who, b) => world.respond(who, b.home, b.accept),
  act: (who, b) => world.act(who, String(b.item), String(b.choice), b),
  chat: (who, b) => world.chat(who, String(b.text ?? '').trim().slice(0, 500)),
  call: (who, b) => world.call(who, String(b.do)),
  contact: (who, b) => world.contact(who, String(b.to)),
  details: (who, b) => world.saveDetails(who, b),
  moveReminder: (who, b) => world.moveReminder(who, b.id, b.date),
  addTrack: (who, b) => world.addTrack(who, b),
  removeTrack: (who, b) => world.removeTrack(who, b.id),
  forget: (who, b) => world.forget(who, b.id),
  lang: (who, b) => world.setLang(who, b.lang),
  next: (who) => world.whatsNext(who),
  nextDay: () => world.nextDay(),
  fillIn: () => world.fillIn(),
  reset: () => { world = newWorld(); recordings.clear(); },
  use: (_, b) => {
    if (typeof b.groq === 'boolean') use.groq = b.groq && !!smart;
    if (typeof b.sarvam === 'boolean') use.sarvam = b.sarvam && !!stt;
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
  return c.json(world.draft(String(body.as ?? ''), body.text));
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
app.post('/api/transcribe/:id', async (c) => {
  const audio = recordings.get(c.req.param('id'));
  if (!use.sarvam || !stt) throw new Problem('The Sarvam voice is switched off.');
  if (!audio) return c.notFound();
  calls.sarvam++;
  try {
    return c.json({ text: await stt.transcribe(audio) });
  } catch {
    throw new Problem('Sarvam couldn’t hear that. Type the words instead.');
  } finally {
    changed();
  }
});
/** Only text the butler already sent to this phone can be spoken, never free text. */
app.get('/api/speak/:item', async (c) => {
  const item = world.item(c.req.query('as') ?? '', c.req.param('item'));
  if (!use.sarvam || !tts || item?.from !== 'butler') return c.notFound();
  const text = (item.speech ?? item.text).slice(0, 500);
  if (!spoken.has(text)) {
    calls.sarvam++;
    changed();
    const audio = tts.speak(text);
    spoken.set(text, audio);
    audio.catch(() => spoken.delete(text));
  }
  try {
    const audio = await spoken.get(text)!;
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
