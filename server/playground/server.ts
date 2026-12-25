/**
 * A local page for trying the conversation engine. A development tool only: it
 * runs the real Conversation Manager without login or daily limits, shows what
 * happened inside, keeps everything in memory and listens only on this computer.
 */
import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { z } from 'zod';
import { ConversationError, createConversationManager, type ChatView } from '../src/conversation/conversation-manager.ts';
import { knownFacts } from '../src/conversation/facts.ts';
import { pendingNudges, resolveNudge } from '../src/conversation/nudges.ts';
import { LANGUAGES, syncQuestions } from '../src/conversation/question-bank.ts';
import { openDb } from '../src/db.ts';
import { createGroq } from '../src/llm/groq.ts';
import { createSarvamStt, createSarvamTts } from '../src/voice/sarvam.ts';

const apiKey = process.env.GROQ_API_KEY;
if (!apiKey) {
  console.error('Set GROQ_API_KEY in server/.env first (see .env.example).');
  process.exit(1);
}
const PORT = Number(process.env.PLAYGROUND_PORT ?? 4100);
const sarvamKey = process.env.SARVAM_API_KEY;
const TYPES = ['Mother', 'Father', 'Brother', 'Sister', 'Grandparent', 'Spouse', 'Child', 'Friend', 'Relative'] as const;

/** Each relationship type is its own family member of "you". Ids are the type names. */
function newWorld() {
  const db = openDb(':memory:');
  syncQuestions(db);
  const user = db.prepare('INSERT INTO users VALUES (?, ?, ?, 0)');
  const relationship = db.prepare(
    'INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES (?, ?, ?, ?, ?, 0)');
  user.run('you', 'you', 'Asha');
  for (const type of TYPES) {
    user.run(type, type, type);
    relationship.run(type, 'you', type, type, type === 'Friend' ? 'Friends' : 'Family');
  }
  const inside = new Map<string, object>(); // conversation id -> details of the last answer
  const manager = createConversationManager({
    db,
    llm: createGroq({ apiKey: apiKey!, model: process.env.GROQ_MODEL }),
    stt: sarvamKey ? createSarvamStt({ apiKey: sarvamKey }) : null,
    tts: sarvamKey ? createSarvamTts({ apiKey: sarvamKey, speaker: process.env.SARVAM_SPEAKER }) : null,
    limits: { perRelationship: Infinity, perFamilyMember: Infinity },
    onProcessed: ({ conversationId, ...details }) => inside.set(conversationId, details),
  });
  return { db, manager, inside };
}
let world = newWorld();
setInterval(() => world.manager.checkSilence(), 30_000);

function report(type: string, chat: ChatView & { transcript?: string }) {
  const { db, inside } = world;
  const { seriousness } = db.prepare('SELECT seriousness FROM conversations WHERE id = ?').get(chat.conversationId) as { seriousness: string };
  const details = chat.needsRetry ? {} : inside.get(chat.conversationId);
  return { ...chat, ...details, level: seriousness, facts: knownFacts(db, type), nudges: pendingNudges(db, 'you') };
}

const app = new Hono();
app.use(async (c, next) => {
  // Stops other websites open in the browser from using this server.
  const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
  const origin = c.req.header('origin');
  if (!hosts.includes(c.req.header('host') ?? '') || (origin && !hosts.some((h) => origin === `http://${h}`))) {
    return c.text('Forbidden', 403);
  }
  await next();
});
app.onError((err, c) => {
  if (err instanceof ConversationError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'Something went wrong. Check the terminal for details.' }, 500);
});
app.get('/', (c) => c.html(readFileSync(new URL('index.html', import.meta.url), 'utf8')));

const Chat = z.object({ relationship: z.enum(TYPES), language: z.enum(LANGUAGES) });
app.post('/start', async (c) => {
  const { relationship: who, language } = Chat.parse(await c.req.json());
  const { manager, db } = world;
  const notice = manager.notice(who, who, language);
  if (!notice.accepted) return c.json({ notice, voice: !!sarvamKey, facts: knownFacts(db, who), nudges: pendingNudges(db, 'you') });
  // "New chat" always means a new one here; the real app resumes an open chat.
  db.prepare(`UPDATE conversations SET status = 'ended' WHERE relationship_id = ?`).run(who);
  return c.json({ voice: !!sarvamKey, ...report(who, manager.start(who, who, language)) });
});
app.post('/agree', async (c) => {
  const { relationship: who, version } = z.object({ relationship: z.enum(TYPES), version: z.number() }).parse(await c.req.json());
  world.manager.acceptNotice(who, who, version);
  return c.json({ ok: true });
});

const Answer = z.object({ relationship: z.enum(TYPES), conversationId: z.string(), clientId: z.string() });
app.post('/answer', async (c) => {
  const input = Answer.extend({ text: z.string() }).parse(await c.req.json());
  return c.json(report(input.relationship, await world.manager.answer(input.relationship, input.conversationId, input)));
});
app.post('/answer-voice', async (c) => {
  const input = Answer.parse(c.req.query());
  const audio = { data: new Uint8Array(await c.req.arrayBuffer()), mimeType: c.req.header('content-type') ?? 'audio/webm' };
  return c.json(report(input.relationship,
    await world.manager.answerByVoice(input.relationship, input.conversationId, { audio, clientId: input.clientId })));
});
app.post('/retry', async (c) => {
  const input = Answer.omit({ clientId: true }).parse(await c.req.json());
  return c.json(report(input.relationship, await world.manager.retry(input.relationship, input.conversationId)));
});
app.post('/speak', async (c) => {
  const input = Answer.omit({ clientId: true }).extend({ messageId: z.string() }).parse(await c.req.json());
  const audio = await world.manager.speak(input.relationship, input.conversationId, input.messageId);
  return c.body(audio.data, 200, { 'Content-Type': audio.mimeType });
});
app.post('/nudge', async (c) => {
  const { id, status } = z.object({ id: z.string(), status: z.enum(['done', 'dismissed']) }).parse(await c.req.json());
  resolveNudge(world.db, 'you', id, status);
  return c.json({ nudges: pendingNudges(world.db, 'you') });
});
app.post('/reset', (c) => {
  world = newWorld();
  return c.json({ ok: true });
});

serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () => console.log(`Playground on http://localhost:${PORT}`));
