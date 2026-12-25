/**
 * Two phones side by side, for seeing what one person's chat does on the
 * other's phone. Both run the real mobile app (its web version) against the
 * real API. A development tool only: people are already logged in, daily limits
 * are off, everything is in memory, and it listens only on this computer.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApp } from '../src/app.ts';
import { createConversationManager } from '../src/conversation/conversation-manager.ts';
import { syncQuestions } from '../src/conversation/question-bank.ts';
import { openDb } from '../src/db.ts';
import { createGroq } from '../src/llm/groq.ts';
import { createSarvamStt, createSarvamTts } from '../src/voice/sarvam.ts';

const { GROQ_API_KEY, GROQ_MODEL, SARVAM_API_KEY, SARVAM_SPEAKER } = process.env;
const WEB = new URL('web/', import.meta.url).pathname;
if (!GROQ_API_KEY) {
  console.error('Set GROQ_API_KEY in server/.env first (see .env.example).');
  process.exit(1);
}
if (!existsSync(`${WEB}index.html`)) {
  console.error('The app isn’t built yet. Start the demo with: npm run demo');
  process.exit(1);
}
const PORT = Number(process.env.DEMO_PORT ?? 4200);
// The app keeps its login per address, so each phone gets its own. The page
// itself is on the first, which lets that phone use the microphone everywhere.
const HOSTS = { sunita: `localhost:${PORT}`, asha: `127.0.0.1:${PORT}` } as const;
type Who = keyof typeof HOSTS;

const LEVELS = {
  low: 'Everyday news, so no call is suggested.',
  medium: 'Worth a personal call. Asha now sees a call suggestion.',
  high: 'Serious. Asha now sees an urgent call suggestion.',
};

function newWorld() {
  const db = openDb(':memory:');
  syncQuestions(db);
  const now = Date.now();
  db.prepare(`INSERT INTO users VALUES ('asha', '+919800000001', 'Asha', ?), ('sunita', '+919800000002', 'Sunita', ?)`).run(now, now);
  db.prepare(`INSERT INTO homes VALUES ('home', 'Sharma family', 'asha', ?)`).run(now);
  const member = db.prepare(
    `INSERT INTO members (id, home_id, phone, name, relationship, category, status, invited_by, created_at) VALUES (?, 'home', ?, ?, ?, ?, 'accepted', ?, ?)`);
  member.run('m-asha', '+919800000001', 'Asha', null, null, null, now);
  member.run('m-sunita', '+919800000002', 'Sunita', 'Mother', 'Family', 'asha', now + 1);
  db.prepare(`INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES ('r', 'asha', 'sunita', 'Mother', 'Family', ?)`).run(now);

  const tokens = {} as Record<Who, string>;
  for (const who of Object.keys(HOSTS) as Who[]) {
    tokens[who] = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)')
      .run(createHash('sha256').update(tokens[who]).digest('hex'), who, now + 24 * 60 * 60 * 1000);
  }

  const steps: { title: string; lines: string[] }[] = [];
  const manager = createConversationManager({
    db,
    llm: createGroq({ apiKey: GROQ_API_KEY!, model: GROQ_MODEL }),
    stt: SARVAM_API_KEY ? createSarvamStt({ apiKey: SARVAM_API_KEY }) : null,
    tts: SARVAM_API_KEY ? createSarvamTts({ apiKey: SARVAM_API_KEY, speaker: SARVAM_SPEAKER }) : null,
    limits: { perRelationship: Infinity, perFamilyMember: Infinity },
    onProcessed: ({ analysis, evaluation, next }) => steps.push({
      title: `Sunita’s answer ${steps.length + 1}`,
      lines: [
        !analysis ? 'The AI couldn’t be reached, so only the emergency words were checked.'
          : analysis.facts.length ? `News for Asha: ${analysis.facts.map((f) => f.fact).join('; ')}.`
          : 'Nothing new worth passing on to Asha.',
        LEVELS[evaluation.level],
        next.kind === 'ask' ? `Next, Sunita is asked: “${next.question.text}”` : 'The chat ends with a goodbye.',
      ],
    }),
  });
  return { db, manager, steps, tokens, api: createApp({ db, sendSms: async () => {}, exposeCodes: true, conversations: manager }) };
}
let world = newWorld();
setInterval(() => world.manager.checkSilence(), 15_000);

const app = new Hono();
app.use(async (c, next) => {
  // Stops other websites open in the browser from using this server.
  const hosts: string[] = Object.values(HOSTS);
  const origin = c.req.header('origin');
  if (!hosts.includes(c.req.header('host') ?? '') || (origin && !hosts.some((h) => origin === `http://${h}`))) return c.text('Forbidden', 403);
  await next();
});
app.all('/api/*', (c) => {
  const url = new URL(c.req.url);
  url.pathname = url.pathname.slice('/api'.length);
  return world.api.fetch(new Request(url, c.req.raw));
});

app.get('/demo', (c) => (c.req.header('host') === HOSTS.sunita
  ? c.html(readFileSync(new URL('index.html', import.meta.url), 'utf8').replaceAll('{{ASHA}}', `http://${HOSTS.asha}`))
  : c.redirect(`http://${HOSTS.sunita}/demo`)));
app.get('/demo/steps', (c) => c.json({ steps: world.steps }));
app.post('/demo/reset', (c) => {
  world.db.close();
  world = newWorld();
  return c.json({ ok: true });
});
// Logs this phone in, then opens the app.
app.get('/demo/phone', (c) => {
  const who: Who = c.req.header('host') === HOSTS.asha ? 'asha' : 'sunita';
  return c.html(`<!doctype html><script>localStorage.setItem('session-token', ${JSON.stringify(world.tokens[who])}); location.replace('/')</script>`);
});

// Opened on its own, the address leads to the demo; inside a phone it is the app.
app.get('/', async (c, next) => (c.req.header('sec-fetch-dest') === 'document' ? c.redirect('/demo') : next()));
app.use(serveStatic({ root: WEB }));
app.get('*', (c) => c.html(readFileSync(`${WEB}index.html`, 'utf8')));

serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () => console.log(`Demo on http://localhost:${PORT}`));
