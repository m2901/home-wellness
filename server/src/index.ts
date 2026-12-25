import { mkdirSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { createConversationManager } from './conversation/conversation-manager.ts';
import { syncQuestions } from './conversation/question-bank.ts';
import { openDb } from './db.ts';
import { createGroq } from './llm/groq.ts';
import { consoleSms } from './sms.ts';
import { createSarvamStt, createSarvamTts } from './voice/sarvam.ts';

// Development returns login codes in the API response, so anyone could log in
// as anyone. Refuse to run that way in production.
if (process.env.NODE_ENV === 'production') {
  throw new Error('Connect a real SMS provider in src/sms.ts before running in production.');
}

const dbPath = process.env.DB_PATH ?? 'data/home.db';
if (dbPath === 'data/home.db') mkdirSync('data', { recursive: true });
const port = Number(process.env.PORT ?? 4000);

const db = openDb(dbPath);
syncQuestions(db);

const { GROQ_API_KEY, GROQ_MODEL, SARVAM_API_KEY, SARVAM_SPEAKER } = process.env;
const conversations = GROQ_API_KEY ? createConversationManager({
  db,
  llm: createGroq({ apiKey: GROQ_API_KEY, model: GROQ_MODEL }),
  stt: SARVAM_API_KEY ? createSarvamStt({ apiKey: SARVAM_API_KEY }) : null,
  tts: SARVAM_API_KEY ? createSarvamTts({ apiKey: SARVAM_API_KEY, speaker: SARVAM_SPEAKER }) : null,
}) : undefined;
if (!conversations) console.warn('Conversations are off: set GROQ_API_KEY in .env (see .env.example).');
else if (!SARVAM_API_KEY) console.warn('Voice is off: set SARVAM_API_KEY in .env (see .env.example).');
setInterval(() => {
  try {
    conversations?.checkSilence();
  } catch (err) {
    console.error(err);
  }
}, 60_000);

const app = createApp({ db, sendSms: consoleSms, exposeCodes: true, conversations });
serve({ fetch: app.fetch, port }, () => console.log(`Home API on http://localhost:${port} (development mode)`));
